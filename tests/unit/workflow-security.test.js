import { describe, test, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const workflowsDir = path.join(root, '.github/workflows');

function readWorkflow(name) {
  return readFileSync(path.join(workflowsDir, name), 'utf8');
}

describe('all GitHub workflows pin actions to a full commit SHA', () => {
  const files = readdirSync(workflowsDir).filter((name) => /\.ya?ml$/.test(name)).sort();

  test('every uses: line is name@40-hex', () => {
    expect(files).toEqual(['ci.yml', 'codeql.yml', 'scorecard.yml']);
    for (const file of files) {
      const yaml = readWorkflow(file);
      const refs = [...yaml.matchAll(/^\s*uses:\s*([^\s#]+)(?:\s*#.*)?$/gm)].map(match => match[1]);
      expect(refs.length, file).toBeGreaterThan(0);
      for (const ref of refs) expect(ref, `${file} ${ref}`).toMatch(/^[^@\s]+@[0-9a-f]{40}$/);
    }
  });

  test('every workflow runs SHA-pinned harden-runner', () => {
    for (const file of files) {
      expect(readWorkflow(file), file).toMatch(/step-security\/harden-runner@[0-9a-f]{40}/);
    }
  });

  // v2.10.2 carries GHSA-cpmj-h4f6-r6pq, GHSA-46g3-37rh-v698, GHSA-g699-3x6g-wm3g,
  // and GHSA-mxr3-8whj-j74r, fixed in 2.12.0 / 2.14.2 / 2.16.0 respectively.
  test('harden-runner is pinned past its known advisories', () => {
    for (const file of files) {
      const yaml = readWorkflow(file);
      expect(yaml, file).toMatch(/step-security\/harden-runner@bf7454d06d71f1098171f2acdf0cd4708d7b5920/);
      expect(yaml, `${file} still pins the advisory-carrying v2.10.2`)
        .not.toMatch(/harden-runner@0080882f6c36860b6ba35c610c98ce87d4e2f26f/);
    }
  });

  // v2.20.0 is the first release that can enforce egress blocking on Windows and
  // macOS runners, so any job left in audit mode there must say why.
  test('every audit-mode egress policy carries a justification', () => {
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const lines = readWorkflow(file).split('\n');
      lines.forEach((line, index) => {
        if (!/egress-policy:\s*audit\s*$/.test(line)) return;
        const preceding = lines.slice(Math.max(0, index - 12), index).join('\n');
        expect(preceding, `${file}:${index + 1} audit mode with no rationale`)
          .toMatch(/#/);
      });
    }
  });

  // A tag is mutable: the same v1.61.1-jammy can be republished with different
  // bytes. Actions are already SHA-pinned for this reason; container images
  // carry the same risk and are pinned to the manifest-list digest.
  test('every container image is pinned to a manifest digest', () => {
    let seen = 0;
    for (const file of files) {
      for (const [, image] of readWorkflow(file).matchAll(/^\s*image:\s*(\S+)\s*$/gm)) {
        seen += 1;
        expect(image, `${file} ${image}`).toMatch(/@sha256:[0-9a-f]{64}$/);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

// The same tool version is written in more than one file. Nothing ties the copies
// together but comments, so a bump that misses one would drift silently.
describe('duplicated tool pins agree', () => {
  test('the Playwright container tag matches the @playwright/test version', () => {
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
    const version = pkg.devDependencies['@playwright/test'];
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    const tags = [
      ...readWorkflow('ci.yml').matchAll(/mcr\.microsoft\.com\/playwright:v([0-9.]+)-/g),
      ...readFileSync(path.join(root, 'CONTRIBUTING.md'), 'utf8').matchAll(/mcr\.microsoft\.com\/playwright:v([0-9.]+)-/g),
    ].map(match => match[1]);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toBe(version);
  });

  test('CI and the full-tree secret scan use the same gitleaks release', () => {
    const ci = /^\s*GL=([0-9.]+)\s*$/m.exec(readWorkflow('ci.yml'));
    const script = /const GITLEAKS_VERSION = '([0-9.]+)';/.exec(
      readFileSync(path.join(root, 'scripts/audit-secrets-fulltree.js'), 'utf8'));
    expect(ci, 'GL= pin in ci.yml').toBeTruthy();
    expect(script, 'GITLEAKS_VERSION in audit-secrets-fulltree.js').toBeTruthy();
    expect(ci[1]).toBe(script[1]);
  });
});

// The reviewed gitleaks false positive in the vendored Mermaid bundle was suppressed by
// file:rule:line fingerprints, which go stale (or hide a real secret on that line) whenever
// sync-vendor.js rebuilds the bundle. It is a path allowlist now, scoped to that one file.
describe('gitleaks suppressions are line-independent', () => {
  test('the repository config extends the default rules and allowlists only the Mermaid bundle', () => {
    const config = readFileSync(path.join(root, '.gitleaks.toml'), 'utf8');
    expect(config).toMatch(/^\[extend\]\s*\nuseDefault = true$/m);
    // Every quoted entry of any list counts, whatever its quoting, so a second path cannot hide.
    expect(config.match(/^\s*(?:'''|["']).*,?\s*$/gm)).toHaveLength(1);
    const paths = [...config.matchAll(/^\s*'''(.+)''',?\s*$/gm)].map((match) => new RegExp(match[1]));
    expect(paths).toHaveLength(1);
    expect(paths[0].test('resources/vendor/mermaid/mermaid.min.js')).toBe(true);
    for (const other of ['resources/vendor/katex/katex.min.js', 'resources/vendor/mermaid/other.js',
      'src/renderer/app.js', 'dist/mermaid.min.js', 'resources/vendor/mermaid/mermaid.min.js.bak']) {
      expect(paths[0].test(other), other).toBe(false);
    }
    // vendor:check pins these bytes, which is what makes the allowlist safe.
    const manifest = JSON.parse(readFileSync(path.join(root, 'resources/vendor/vendor-manifest.json'), 'utf8'));
    expect(manifest.assets.some((asset) => asset.file === 'resources/vendor/mermaid/mermaid.min.js')).toBe(true);
  });
});

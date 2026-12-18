import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');
const pkg = JSON.parse(read('package.json'));

describe('automated dependency update policy', () => {
  const dependabot = read('.github/dependabot.yml');

  // A freshly published version is the window where a compromised release is
  // still unreported; a cooldown keeps it out of an auto-merged PR until the
  // ecosystem has had a chance to catch it.
  test('every ecosystem waits out a cooldown before opening a PR', () => {
    const ecosystems = [...dependabot.matchAll(/^\s+- package-ecosystem:/gm)].length;
    const cooldowns = [...dependabot.matchAll(/^\s+cooldown:$/gm)].length;
    expect(ecosystems).toBeGreaterThan(0);
    expect(cooldowns).toBe(ecosystems);
  });

  // github-actions accepts only default-days; the semver-scoped keys are
  // rejected for ecosystems that do not advertise SemVer support.
  test('scopes the semver cooldown keys to the npm ecosystem', () => {
    const [, actions] = dependabot.split('- package-ecosystem: github-actions');
    expect(actions).toBeDefined();
    expect(actions).toMatch(/default-days:/);
    expect(actions).not.toMatch(/semver-(major|minor|patch)-days:/);
  });

  // Version updates are paused by the owner: a limit of 0 lets
  // Dependabot open no PR, and every ecosystem must carry it.
  test('every ecosystem opens no version-update PR', () => {
    const ecosystems = [...dependabot.matchAll(/^\s+- package-ecosystem:/gm)].length;
    const limits = [...dependabot.matchAll(/^\s+open-pull-requests-limit:\s*(\d+)$/gm)].map((m) => m[1]);
    expect(limits).toEqual(Array(ecosystems).fill('0'));
  });
});

describe('dependency overrides', () => {
  // An override pins a transitive package for every consumer, so a stale one
  // silently holds the whole tree on a vulnerable release.
  test('no override pins a version with a known advisory', () => {
    // fast-uri 3.1.4 is GHSA-7p8r-x3mc-p8w7; fixed in 3.1.5.
    expect(pkg.overrides['fast-uri']).not.toBe('3.1.4');
  });

  // An override for a package nothing installs is dead weight that reads like a
  // security pin. The lockfile lists every installed package as node_modules/<name>.
  test('every override names a package that is in the lockfile', () => {
    const installed = Object.keys(JSON.parse(read('package-lock.json')).packages);
    const dead = Object.keys(pkg.overrides ?? {}).filter((name) => !installed.some(
      (key) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`),
    ));
    expect(dead).toEqual([]);
  });

  test('every override is a resolvable version specifier', () => {
    const VERSION = /^[\^~]?\d+(?:\.\d+){2}(?:[-+][0-9A-Za-z.-]+)?$/;
    // A nested override (what mermaid bundles, or a package's own copy inside
    // app-builder-lib) names a version or a pinned direct dependency by reference
    // ("$katex"), so the two cannot drift apart. Nesting is checked at every depth.
    const check = (path, spec) => {
      if (typeof spec !== 'string') {
        expect(spec, path).toBeTypeOf('object');
        for (const [child, childSpec] of Object.entries(spec)) check(`${path} > ${child}`, childSpec);
        return;
      }
      if (spec.startsWith('$')) expect(pkg.devDependencies[spec.slice(1)], path).toMatch(VERSION);
      else expect(spec, path).toMatch(VERSION);
    };
    for (const [name, spec] of Object.entries(pkg.overrides ?? {})) check(name, spec);
  });
});

// The shipped runtime and the sanitizer are held at or above the first
// release that fixes their known advisories, and no direct pin is one npm has deprecated.
// The floors are an advisory table: raise them when a new advisory lands.
describe('shipped and security-critical dependencies', () => {
  const lock = JSON.parse(read('package-lock.json'));
  const locked = (name) => lock.packages[`node_modules/${name}`];
  const atLeast = (version, floor) => {
    // A prerelease or a missing entry is never "at least" a release floor.
    if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) return false;
    const [a, b] = [version, floor].map((v) => v.split('.').map(Number));
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return true;
  };

  test.each([
    ['electron', '44.9.1', 'GHSA-jr5w-w6x2-84p9'],
    ['dompurify', '3.4.17', 'GHSA-cg2g-xh64-v4q7, GHSA-mrv2-3pqr-j5jr, GHSA-c6gr-qvv4-5v3f'],
  ])('%s is at or above %s, the first release that fixes %s', (name, floor) => {
    expect(atLeast(pkg.devDependencies[name], floor), `package.json ${name}`).toBe(true);
    expect(atLeast(locked(name)?.version, floor), `lockfile ${name}`).toBe(true);
  });

  // The test and build toolchain runs on the release machine, so its advisories count too.
  test.each([
    ['vitest', '4.1.12', 'GHSA-qxg6-89mg-rqv8, GHSA-xp26-3454-mjgp'],
    ['@vitest/coverage-v8', '4.1.12', 'the same vitest release line'],
  ])('direct dev dependency %s is at or above %s (%s)', (name, floor) => {
    expect(atLeast(pkg.devDependencies[name], floor), `package.json ${name}`).toBe(true);
    expect(atLeast(locked(name)?.version, floor), `lockfile ${name}`).toBe(true);
  });

  // One floor per major line that is installed: node-gyp keeps its own undici 6.x, whose
  // advisories end below 6.28.1. A copy on a major with no floor here fails until one is added.
  test.each([
    ['@vitest/mocker', { 4: '4.1.12' }, 'GHSA-qxg6-89mg-rqv8'],
    ['vite', { 8: '8.3.3' }, 'GHSA-9jrq-w75r-8gcw and five more'],
    ['undici', { 6: '6.28.1', 7: '7.30.1' }, 'GHSA-r53p-7pc4-xj5r; GHSA-4qv8-2p9j-2685 and two more'],
    ['fast-uri', { 3: '3.1.9' }, 'GHSA-w74x-v6f9-j3xg and three more'],
  ])('every installed %s is at or above the floor for its major line %o (%s)', (name, floors) => {
    const copies = Object.entries(lock.packages)
      .filter(([key]) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`));
    expect(copies.length, name).toBeGreaterThan(0);
    const floorOf = (version) => floors[String(version ?? '').split('.')[0]];
    for (const [key, entry] of copies) {
      expect(floorOf(entry.version), `${key}@${entry.version} has no floor for its major`).toBeDefined();
      expect(atLeast(entry.version, floorOf(entry.version)), `${key}@${entry.version}`).toBe(true);
    }
    if (pkg.overrides?.[name]) expect(atLeast(pkg.overrides[name], floorOf(pkg.overrides[name])), `override ${name}`).toBe(true);
  });

  test('no direct dependency is locked at a version npm marks deprecated', () => {
    const deprecated = Object.keys(pkg.devDependencies).filter((name) => locked(name)?.deprecated);
    expect(deprecated).toEqual([]);
  });
});

describe('software bill of materials coverage', () => {
  // This project declares no runtime dependencies — everything ships vendored —
  // so every lockfile entry is dev-scoped. Syft omits dev dependencies by
  // default, which reduced the SBOM to a single component and made grype report
  // an empty tree as clean. The config below is what keeps that from recurring.
  test('syft is configured to catalog dev dependencies', () => {
    const syft = read('.syft.yaml');
    expect(syft).toMatch(/include-dev-dependencies:\s*true/);
  });

  test('the lockfile really is dev-only, which is why the setting matters', () => {
    expect(pkg.dependencies).toBeUndefined();
    expect(Object.keys(pkg.devDependencies).length).toBeGreaterThan(0);
  });
});

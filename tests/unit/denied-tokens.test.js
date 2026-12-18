// Guard: no tracked file name or text may contain a denied token. The tokens are stored only
// as SHA-256 hashes, so this file does not spell them out.
//
// Each file is split into lower-case words: on every character that is not a letter or a
// digit, and on camelCase boundaries ("fooBarBaz" -> foo, bar, baz; "ABCDef" -> abc, def).
// Runs of 1 to MAX_WORDS adjacent words are joined without a separator and hashed, so a token
// is caught however it is spaced, dotted, dashed, cased or embedded in an identifier.
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');

const DENIED = new Set([
  '59ca97e44c5a016fe3273e86cc7f1b709b5af3f90c687cbbab415ad72bc03c4b',
  '1b769a3a5586840e56f712bbf13f16f662dad852509dacece0af05b9f917ec78',
  '434664ee218c197924f61b973a3e6085ebeb6dc3ad87dfc44a634a2b4deb1df1',
  'd543e2cac5e4324fcd7ea658d7fbd47eb9b7ffb5e371acc6cf1f2f38a41898b3',
  '76ca05ba6287fbd14d08f2707ae7cecebb2c666f005725672f2dab725f293ecd',
  '4ebf9699b7329af94e2d9fe70a1f310f934525d77a91c1d3288c3cf72cae2795',
]);
// The lengths of the denied tokens: only joined runs of these lengths are hashed.
const LENGTHS = new Set([4, 6, 11, 13, 16]);
const MAX_WORDS = 4;

// Word lists are not product text: the spell-check dictionary holds ordinary English words.
const SKIPPED = /^resources\/spell\/.*\.(dic|aff)$/;
const BINARY = /\.(png|ico|icns|bmp|jpe?g|gif|webp|woff2?|ttf|otf|zip|gz|7z|exe|dll|node|bin|pdf|wasm)$/i;

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// Minified vendor code repeats the same short runs thousands of times: hash each run once.
const seen = new Map();
function isDenied(joined, denied) {
  if (denied !== DENIED) return denied.has(sha256(joined));
  let hit = seen.get(joined);
  if (hit === undefined) {
    hit = denied.has(sha256(joined));
    seen.set(joined, hit);
  }
  return hit;
}

function words(text) {
  return text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The first denied run in `text`, as the words that formed it, or null. */
function findDenied(text, denied = DENIED, lengths = LENGTHS) {
  const list = words(text);
  for (let i = 0; i < list.length; i += 1) {
    let joined = '';
    for (let n = 0; n < MAX_WORDS && i + n < list.length; n += 1) {
      joined += list[i + n];
      if (joined.length > 16) break;
      if (lengths.has(joined.length) && isDenied(joined, denied)) return list.slice(i, i + n + 1).join(' ');
    }
  }
  return null;
}

function trackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter(Boolean).filter((f) => fs.existsSync(path.join(ROOT, f)));
}

describe('denied tokens', () => {
  const files = trackedFiles();

  test('the matcher catches a token however it is written', () => {
    const denied = new Set([sha256('fooqux')]);
    const lengths = new Set([6]);
    for (const text of ['fooqux', 'FOO QUX', 'Foo.Qux.Tool', 'foo-qux', 'parseFooQuxUrl', 'FOO_QUX_TEST', 'x FooQux y']) {
      expect(findDenied(text, denied, lengths)).not.toBeNull();
    }
    for (const text of ['foo', 'quxfoo', 'food quxe', 'foo bar qux']) {
      expect(findDenied(text, denied, lengths)).toBeNull();
    }
  });

  test('the matcher catches a GUID-like token in any case and with its dashes', () => {
    const denied = new Set([sha256('0a1b2c3d4e5f')]);
    const lengths = new Set([12]);
    for (const text of ['0a1b2c3d4e5f', '{0A1B2C3D-4E5F-9999}', '0a1b2c3d-4e5f']) {
      expect(findDenied(text, denied, lengths)).not.toBeNull();
    }
    expect(findDenied('0a1b2c3d-4e5e', denied, lengths)).toBeNull();
  });

  test('no tracked file name contains one', () => {
    const hits = files.filter((file) => findDenied(file));
    expect(hits).toEqual([]);
  });

  test('no tracked text file contains one', () => {
    const hits = [];
    for (const file of files) {
      if (SKIPPED.test(file) || BINARY.test(file)) continue;
      const found = findDenied(fs.readFileSync(path.join(ROOT, file), 'utf8'));
      if (found) hits.push(`${file}: "${found}"`);
    }
    expect(hits).toEqual([]);
  }, 60_000);

  test('scans a meaningful number of files', () => {
    expect(files.length).toBeGreaterThan(200);
  });
});

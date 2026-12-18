import { describe, expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkg = require('../../package.json');
const root = path.resolve(import.meta.dirname, '..', '..');

// NSIS draws these bitmaps as they are (nearest-neighbour stretch at other sizes) and only
// reads the plain 24-bit BI_RGB format: anything else shows a blank or skewed picture.
const ART = [
  { key: 'installerSidebar', width: 164, height: 314 },
  { key: 'uninstallerSidebar', width: 164, height: 314 },
  { key: 'installerHeader', width: 150, height: 57 },
];

function readBmpHeader(file) {
  const buffer = readFileSync(file);
  return {
    size: buffer.length,
    signature: buffer.toString('latin1', 0, 2),
    pixelOffset: buffer.readUInt32LE(10),
    headerSize: buffer.readUInt32LE(14),
    width: buffer.readInt32LE(18),
    height: buffer.readInt32LE(22),
    planes: buffer.readUInt16LE(26),
    bitsPerPixel: buffer.readUInt16LE(28),
    compression: buffer.readUInt32LE(30),
  };
}

describe('installer artwork', () => {
  for (const { key, width, height } of ART) {
    test(`${key} is a plain 24-bit ${width}x${height} BMP`, () => {
      const relative = pkg.build.nsis[key];
      expect(relative).toMatch(/^build\/installer\/art\/[a-z-]+\.bmp$/);
      const file = path.join(root, relative);
      expect(existsSync(file)).toBe(true);
      const bmp = readBmpHeader(file);
      expect(bmp.signature).toBe('BM');
      expect(bmp.headerSize).toBe(40); // BITMAPINFOHEADER: no colour-space block
      expect(bmp.bitsPerPixel).toBe(24);
      expect(bmp.compression).toBe(0); // BI_RGB
      expect(bmp.planes).toBe(1);
      expect(bmp.width).toBe(width);
      expect(Math.abs(bmp.height)).toBe(height);
      // 24-bit rows are padded to four bytes.
      const stride = Math.ceil((width * 3) / 4) * 4;
      expect(bmp.size).toBe(bmp.pixelOffset + stride * height);
    });
  }

  test('the wizard is multi-page (oneClick off), which is what shows the pictures', () => {
    expect(pkg.build.nsis.oneClick).toBe(false);
  });

  test('the art can be regenerated with one npm script', () => {
    expect(pkg.scripts['installer-art:generate']).toBe('node scripts/generate-installer-art.mjs');
    expect(existsSync(path.join(root, 'scripts', 'generate-installer-art.mjs'))).toBe(true);
  });

  test('only the English and Arabic Chromium locales ship', () => {
    expect(pkg.build.win.electronLanguages).toEqual(['en-US', 'ar']);
  });

  test('the Inno source-manifest policy lists exactly the shipped Chromium locales', () => {
    // build-installer.ps1 refuses a packaged tree whose files differ from this allowlist,
    // so a locale list that drifts from electronLanguages breaks the Inno build.
    const policy = JSON.parse(readFileSync(path.join(root, 'build', 'installer', 'source-manifest-policy.json'), 'utf8'));
    const locales = policy.files.filter((file) => file.startsWith('locales/')).sort();
    const shipped = pkg.build.win.electronLanguages.map((lang) => `locales/${lang}.pak`).sort();
    expect(locales).toEqual(shipped);
  });
});

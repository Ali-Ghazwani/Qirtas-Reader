import { describe, test, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { dialogText } = require('../../src/main/dialog-text.js');

// The native file dialogs were English in the Arabic interface.
describe('dialogText', () => {
  test('Arabic interface → Arabic titles and filter names', () => {
    const ar = dialogText('ar');
    expect(ar.openFolder).toBe('فتح مجلد');
    expect(ar.openFile).toBe('فتح ملف');
    expect(ar.exportPdf).toBe('تصدير PDF');
  });

  test('anything else → the English text the main tests pin', () => {
    for (const locale of ['en', undefined, null, 'fr']) {
      expect(dialogText(locale).openFile).toBe('Open File');
      expect(dialogText(locale).markdown).toBe('Markdown');
    }
  });

  test('both languages have the same keys, none empty', () => {
    const en = dialogText('en');
    const ar = dialogText('ar');
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
    for (const value of [...Object.values(en), ...Object.values(ar)]) expect(value.trim()).not.toBe('');
  });
});

// Main names the product before the page loads; the page's catalog must say the same.
describe('product name', () => {
  test('matches the renderer catalog key app.name in both languages', async () => {
    const { t } = await import('../../src/renderer/locale.js');
    expect(dialogText('en').appName).toBe('Qirtas Reader');
    expect(dialogText('ar').appName).toBe('قارئ القرطاس');
    expect(t('app.name', 'en')).toBe(dialogText('en').appName);
    expect(t('app.name', 'ar')).toBe(dialogText('ar').appName);
  });
});

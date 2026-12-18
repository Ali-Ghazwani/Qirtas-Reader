// @ts-check
// Temporary post-fix probe: real Chromium + the app's Trusted Types policy + DOMPurify 3.5.1.
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const CORPUS = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'security-corpus.json'), 'utf8'));

test('security corpus stays inert in Chromium', async ({ page }) => {
  await page.goto('file:///' + path.join(ROOT, 'src', 'renderer', 'index.html').replace(/\\/g, '/'));
  await page.locator('#app').waitFor({ state: 'visible' });
  const result = await page.evaluate((corpus) => {
    const violations = [];
    for (const payload of corpus) {
      let html;
      try { html = window.parseMarkdown(payload.html); } catch { violations.push(`${payload.id}:throw`); continue; }
      const host = document.createElement('div');
      document.body.appendChild(host);
      host.innerHTML = html;
      for (const tag of ['script', 'iframe', 'object', 'embed', 'form', 'style', 'meta', 'base', 'link']) {
        if (host.querySelector(tag)) violations.push(`${payload.id}:tag:${tag}`);
      }
      for (const el of host.querySelectorAll('*')) {
        for (const attr of [...el.attributes]) {
          const n = attr.name.toLowerCase();
          const v = attr.value;
          if (/^on/.test(n)) violations.push(`${payload.id}:@${n}`);
          if (['style', 'srcdoc', 'formaction'].includes(n)) violations.push(`${payload.id}:@${n}`);
          if (['href', 'src', 'xlink:href'].includes(n) && /^\s*(?:javascript|data:text\/html|vbscript):/i.test(v)) violations.push(`${payload.id}:uri`);
        }
      }
      host.remove();
    }
    return { violations, xss: window.__xss };
  }, CORPUS);
  expect(result.violations).toEqual([]);
  expect(result.xss).toBeUndefined();
});

test('default policy drops form/style/meta and keeps app ids/styles', async ({ page }) => {
  await page.goto('file:///' + path.join(ROOT, 'src', 'renderer', 'index.html').replace(/\\/g, '/'));
  await page.locator('#app').waitFor({ state: 'visible' });
  const out = await page.evaluate(() => {
    const d = document.createElement('div');
    d.innerHTML = '<form action="https://evil"><input name="x"></form><style>body{display:none}</style>'
      + '<meta http-equiv="refresh" content="0;url=https://evil"><div id="dlgSaveBtn" style="color:red">x</div>';
    return d.innerHTML;
  });
  expect(out).not.toMatch(/<form|<style|<meta/i);
  expect(out).toContain('id="dlgSaveBtn"');
  expect(out).toContain('style="color:red"');
});

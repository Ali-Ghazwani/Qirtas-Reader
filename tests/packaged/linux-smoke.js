'use strict';

/**
 * linux-smoke.js — start a packaged Linux build and prove the main flow works.
 *
 *   npx electron-builder --linux --x64 --dir --config.extraMetadata.qirtasTestBuild=true -c.directories.output=dist-smoke
 *   node tests/packaged/linux-smoke.js dist-smoke/linux-unpacked/qirtasreader
 *
 * A release build refuses --remote-debugging-port (launch-guard.js), so the smoke runs on a test
 * build. docs/BUILD.md has the full sequence.
 *
 * Needs a display (WSLg, X11 or Wayland). It starts the real packaged binary five times, each
 * with its own empty profile, and drives the window over the Chromium DevTools protocol:
 *   1. a note passed by path opens and is rendered;
 *   2. text typed into it is written to the file by Ctrl+S;
 *   3. a note passed as a file:// URL (the `%U` of the .desktop entry) opens;
 *   4. no spellchecker dictionary was downloaded into any of the profiles;
 *   5. the local spellchecker underlines an Arabic and an English misspelling: its utility
 *      process and its bundled dictionaries load from inside app.asar.
 * Exits non-zero on the first step that fails.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');
const { chromium } = require('@playwright/test');

const PORT = 9333;
const MARK = 'typed by the smoke test';

const ended = (child) => child.exitCode !== null || child.signalCode !== null;

/**
 * Resolves once the child has ended: with an exit code, by a signal, or by never starting.
 * A crashed Electron reports exitCode null and a signal such as SIGTRAP. Waiting only for an
 * 'exit' event that had already fired emptied the event loop, and node quit with status 0.
 */
function waitForExit(child) {
  return new Promise((resolve) => {
    if (ended(child)) { resolve(); return; }
    child.once('exit', () => resolve());
    child.once('error', () => resolve());
  });
}

async function withApp(binary, profile, noteArgument, run) {
  const child = spawn(binary, [`--remote-debugging-port=${PORT}`, noteArgument], {
    env: { ...process.env, XDG_CONFIG_HOME: profile }, stdio: 'ignore',
  });
  let spawnError = null;
  child.once('error', (error) => { spawnError = error; });
  let browser = null;
  try {
    const deadline = Date.now() + 30000;
    while (!browser) {
      if (spawnError) throw new Error(`the app could not be started: ${spawnError.message}`);
      if (ended(child)) throw new Error(`the app ended before its window opened (code ${child.exitCode}, signal ${child.signalCode})`);
      try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`); } catch (error) {
        if (Date.now() > deadline) throw new Error(`the app did not start: ${error.message}`);
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    const page = browser.contexts()[0].pages()[0];
    await page.waitForSelector('#noteContent h1', { timeout: 20000 });
    return await run(page);
  } finally {
    if (browser) await browser.close().catch(() => {});
    child.kill();
    await waitForExit(child);
  }
}

async function main() {
  const binary = path.resolve(process.argv[2] || '');
  if (!process.argv[2] || !fs.existsSync(binary)) throw new Error('usage: node tests/packaged/linux-smoke.js <path to the packaged binary>');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'qirtas-smoke-'));
  const byPath = path.join(work, 'by-path.md');
  const byUrl = path.join(work, 'by url ملف.md');
  fs.writeFileSync(byPath, '# Opened by path\n\nfirst line\n');
  fs.writeFileSync(byUrl, '# Opened by URL\n\nمرحبا\n');
  const spelling = path.join(work, 'spelling.md');
  fs.writeFileSync(spelling, '# Spelling\n\nThe quick brownn fox.\n\nكتب الطالب الدرسس.\n');
  const profile = (name) => { const dir = path.join(work, name); fs.mkdirSync(dir); return dir; };

  const heading = await withApp(binary, profile('p1'), byPath, (page) => page.textContent('#noteContent h1'));
  if (heading.trim() !== 'Opened by path') throw new Error(`open by path: the window shows "${heading}"`);
  console.log('ok  1/5 a note passed by path opens');

  await withApp(binary, profile('p2'), byPath, async (page) => {
    // A packaged build exposes no test hooks, so switch to Edit mode the way a user does.
    if (!(await page.locator('.cm-content').isVisible())) await page.keyboard.press('Control+e');
    await page.click('.cm-content');
    await page.keyboard.press('Control+End');
    await page.keyboard.type(`\n${MARK}\n`);
    await page.keyboard.press('Control+s');
    const deadline = Date.now() + 10000;
    while (!fs.readFileSync(byPath, 'utf8').includes(MARK)) {
      if (Date.now() > deadline) throw new Error('save: the typed text is not in the file 10 s after Ctrl+S');
      await page.waitForTimeout(200);
    }
  });
  const saved = fs.readFileSync(byPath, 'utf8');
  if (!saved.startsWith('# Opened by path\n\nfirst line\n')) throw new Error(`save: the original text changed: ${JSON.stringify(saved)}`);
  console.log('ok  2/5 typed text is saved to the file by Ctrl+S');

  const urlHeading = await withApp(binary, profile('p3'), pathToFileURL(byUrl).href, (page) => page.textContent('#noteContent h1'));
  if (urlHeading.trim() !== 'Opened by URL') throw new Error(`open by file:// URL: the window shows "${urlHeading}"`);
  console.log('ok  3/5 a note passed as a file:// URL opens');

  // A packaged build once wrote Dictionaries/en-US-10-1.bdic into a new
  // profile a few seconds after it started, with the spellchecker disabled. Give the app the
  // time it needed, then look in every profile of this run.
  await withApp(binary, profile('p4'), byPath, (page) => page.waitForTimeout(12000));
  const dictionaries = fs.readdirSync(work, { recursive: true }).map(String).filter((name) => /\.bdic$/i.test(name));
  if (dictionaries.length) throw new Error(`a spellchecker dictionary was downloaded: ${dictionaries.join(', ')}`);
  console.log('ok  4/5 no spellchecker dictionary was downloaded');

  const underlined = await withApp(binary, profile('p5'), spelling, async (page) => {
    if (!(await page.locator('.cm-content').isVisible())) await page.keyboard.press('Control+e');
    const deadline = Date.now() + 20000;
    let words = [];
    while (words.length < 2) {
      if (Date.now() > deadline) throw new Error(`spellcheck: underlined ${JSON.stringify(words)} after 20 s`);
      await page.waitForTimeout(250);
      words = await page.locator('.cm-misspelled').allTextContents();
    }
    return words;
  });
  if (JSON.stringify(underlined) !== JSON.stringify(['brownn', 'الدرسس'])) throw new Error(`spellcheck: underlined ${JSON.stringify(underlined)}`);
  console.log('ok  5/5 the local spellchecker underlines Arabic and English misspellings');

  fs.rmSync(work, { recursive: true, force: true });
}

if (require.main === module) {
  let finished = false;
  // Safety net: if anything ever leaves main() pending with an empty event loop, say so and
  // fail instead of ending with status 0.
  process.on('beforeExit', () => {
    if (finished) return;
    finished = true;
    console.error('FAILED: the smoke test stopped before it finished');
    process.exitCode = 1;
  });
  main().then(() => { finished = true; }, (error) => {
    finished = true;
    console.error(`FAILED: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { waitForExit };

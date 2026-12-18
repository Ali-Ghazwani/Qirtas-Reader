/**
 * spellcheck.spec.js (Electron lane) — end to end: the local spellchecker with the REAL main
 * process, the real spellcheck utility process (Hunspell, WebAssembly) and the bundled
 * Arabic and English dictionaries.
 *
 * Proves:
 *   - misspelled Arabic and English words are underlined in Edit mode
 *   - suggestions come from the real dictionary
 *   - "Add to dictionary" lands in <userData>/spelling-words.json and survives a restart
 *   - Chromium's own spellchecker never downloads a dictionary (no Dictionaries folder) and
 *     nothing goes to the web
 *   - a spellcheck process that keeps crashing ends in one notice, not a stream of them
 */
const { test, expect, _electron: electron } = require('@playwright/test');
const { closeApp } = require('./helpers');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const NOTE = 'The quick brownn fox.\n\nكتب الطالب الدرسس في المدرسة.\n';

test.describe('local spellcheck @electron', () => {
  let electronApp;
  let page;
  let tempRoot;
  let profile;
  let vault;

  async function launch() {
    electronApp = await electron.launch({
      args: ['--user-data-dir=' + profile, ROOT],
      env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true', ELECTRON_ENABLE_LOGGING: '0' },
    });
    page = await electronApp.firstWindow();
    await page.locator('#app').waitFor({ state: 'visible' });
    await page.waitForFunction(() => typeof window.openVault === 'function');
    await electronApp.evaluate(({ dialog, session }, dir) => {
      globalThis.__web = [];
      session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
        if (/^https?:/i.test(details.url)) globalThis.__web.push(details.url);
        callback({});
      });
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    }, vault);
  }

  async function openNote() {
    await page.evaluate(() => window.openVault());
    await page.waitForFunction(() => window._appState.files.some((f) => f.name === 'note.md' && f.vaultId));
    await page.evaluate(() => {
      window.renderFile(window._appState.files.findIndex((f) => f.name === 'note.md'));
      window.setViewMode('edit');
    });
    await page.locator('.cm-content').waitFor();
  }

  const underlined = () => page.locator('.cm-misspelled').allTextContents();

  /** The pids of the running spellcheck utility processes. */
  const spellPids = () => electronApp.evaluate(({ app }) => app.getAppMetrics()
    .filter((m) => m.type === 'Utility' && m.name === 'Qirtas Reader Spellcheck')
    .map((m) => m.pid));

  test.beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qirtas-spell-'));
    profile = path.join(tempRoot, 'profile');
    fs.mkdirSync(profile);
    vault = path.join(tempRoot, 'Vault');
    fs.mkdirSync(vault);
    fs.writeFileSync(path.join(vault, 'note.md'), NOTE, 'utf8');
    await launch();
    await openNote();
  });

  test.afterEach(async () => {
    await closeApp(electronApp, page);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('misspelled Arabic and English words are underlined; suggestions come from the dictionary', async () => {
    await expect.poll(underlined, { timeout: 20_000 }).toEqual(['brownn', 'الدرسس']);
    const en = await page.evaluate(() => window.electronAPI.spellSuggest('brownn'));
    expect(en.suggestions).toContain('brown');
    const ar = await page.evaluate(() => window.electronAPI.spellSuggest('المدرصة'));
    expect(ar.suggestions).toContain('المدرسة');
    expect(await spellPids()).toHaveLength(1);
    expect(await electronApp.evaluate(() => globalThis.__web)).toEqual([]);
    const dirs = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) { dirs.push(entry.name); walk(path.join(dir, entry.name)); }
      }
    };
    walk(profile);
    expect(dirs).not.toContain('Dictionaries');
    expect(fs.readdirSync(profile, { recursive: true }).filter((name) => String(name).endsWith('.bdic'))).toEqual([]);
  });

  test('Add to dictionary is kept in userData and survives a restart', async () => {
    await expect.poll(underlined, { timeout: 20_000 }).toContain('brownn');
    expect(await page.evaluate(() => window.electronAPI.spellAddWord('brownn'))).toEqual({ ok: true });
    const file = path.join(profile, 'spelling-words.json');
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ version: 1, words: ['brownn'] });
    expect(await page.evaluate(() => window.electronAPI.spellCheck({ ar: [], en: ['brownn', 'foxx'] })))
      .toEqual({ misspelled: { ar: [], en: ['foxx'] } });

    await closeApp(electronApp, page);
    await launch();
    expect(await page.evaluate(() => window.electronAPI.spellListWords())).toEqual({ words: ['brownn'] });
    await openNote();
    await expect.poll(underlined, { timeout: 20_000 }).toEqual(['الدرسس']);
  });

  test('turning spellcheck off ends the process', async () => {
    await expect.poll(underlined, { timeout: 20_000 }).toHaveLength(2);
    expect(await spellPids()).toHaveLength(1);
    await page.evaluate(() => window.showSettings());
    await page.locator('#setSpell').click();
    await expect.poll(underlined).toEqual([]);
    await expect.poll(spellPids, { timeout: 10_000 }).toEqual([]);
    expect(await page.evaluate(() => window.electronAPI.spellCheck({ ar: [], en: ['foxx'] }))).toEqual({ error: 'spell-off' });
  });

  test('a process that keeps crashing ends in one notice', async () => {
    await expect.poll(underlined, { timeout: 20_000 }).toHaveLength(2);
    await page.evaluate(() => {
      window.__spellToasts = 0;
      const toast = document.getElementById('toast');
      new MutationObserver(() => {
        if (/spell/i.test(toast.textContent || '')) window.__spellToasts += 1;
      }).observe(toast, { childList: true, characterData: true, subtree: true });
    });
    // Three crashes use up the restarts (maxRestarts 2); each restart is started by a check.
    for (let i = 0; i < 3; i += 1) {
      if (i > 0) await page.evaluate((word) => window.electronAPI.spellCheck({ ar: [], en: [word] }), `wordd${'abc'[i]}`);
      const [pid] = await spellPids();
      expect(pid, `spellcheck process ${i + 1}`).toBeTruthy();
      process.kill(pid);
      await expect.poll(spellPids).toEqual([]);
    }
    expect(await page.evaluate(() => window.electronAPI.spellCheck({ ar: [], en: ['foxx'] }))).toEqual({ error: 'spell-unavailable' });
    // The editor asks about new words, learns that the spellchecker is gone, and says so once.
    await page.evaluate(() => {
      const view = window.getActiveCmAdapter()._view;
      view.dispatch({ changes: { from: view.state.doc.length, insert: '\nnew wordz here\n' } });
    });
    await expect.poll(() => page.evaluate(() => window.__spellToasts)).toBe(1);
    await page.evaluate(() => {
      const view = window.getActiveCmAdapter()._view;
      view.dispatch({ changes: { from: view.state.doc.length, insert: 'more wordx\n' } });
    });
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => window.__spellToasts)).toBe(1);
    expect(await spellPids()).toEqual([]);
  });
});

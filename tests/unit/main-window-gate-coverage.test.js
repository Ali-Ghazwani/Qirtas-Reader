/**
 * main-window-gate-coverage.test.js — Window-controller lanes
 * that had drifted below the coverage floors — chrome IPC guards, fullscreen echo,
 * load-failure logging, the webview block, dirty-state clamping, and display clamps.
 */
import { describe, expect, test, vi } from 'vitest';
import { bootstrap } from '../../src/main/index.js';
import { buildMockElectron, buildMockFs, buildMockProc } from '../helpers/main-harness.js';

const onHandler = (mock, channel) => mock.on.mock.calls.find((c) => c[0] === channel)?.[1];

async function boot(electron = buildMockElectron()) {
  const fs = buildMockFs();
  const boot0 = bootstrap({ electron, fs, proc: buildMockProc(['node', 'src/main/index.js']) });
  await new Promise((r) => setTimeout(r, 20));
  boot0.createWindow();
  return { boot: boot0, electron, fs };
}

// The log lines written so far, parsed (index.js writeLog appends one JSON object per line).
const logLines = (fs) => fs.appendFileSync.mock.calls.flatMap((c) => String(c[1]).split('\n').filter(Boolean).map((l) => JSON.parse(l)));

// Load the page, then ask the window to close: the renderer is asked, and the 20 s failsafe
// that force-closes a renderer that never answers is armed.
function armFailsafe(electron) {
  onHandler(electron._mockWin.webContents, 'did-finish-load')();
  onHandler(electron._mockWin, 'close')({ preventDefault: vi.fn() });
}

// Right-click on a web link: main stashes the menu under a nonce and sends it to the page.
function openLinkMenu(electron) {
  const wc = electron._mockWin.webContents;
  wc.send.mockClear();
  onHandler(wc, 'context-menu')({}, { linkURL: 'https://example.com/', x: 1, y: 2 });
  const [, payload] = wc.send.mock.calls.find((c) => c[0] === 'context-menu:show');
  return { nonce: payload.nonce, index: payload.descriptors.findIndex((d) => d.id === 'open-link') };
}

describe('window-controller lanes', () => {
  test('still boots and registers the IPC handlers when Menu is unavailable', async () => {
    const electron = buildMockElectron();
    electron.Menu = undefined;
    await boot(electron);
    const channels = electron.ipcMain.handle.mock.calls.map((c) => c[0]);
    expect(channels).toEqual(expect.arrayContaining(['dialog:openFolder', 'dialog:openFile', 'fs:readFile']));
    expect(electron._mockWin.loadURL).toHaveBeenCalled(); // the window was still created
  });

  test('doc:dirty-state accepts a count in range and refuses junk', async () => {
    const { electron, fs } = await boot();
    const handler = onHandler(electron.ipcMain, 'doc:dirty-state');
    // 4 is kept; every later value is junk and must not replace it. The count is only seen in
    // the failsafe's log line, so close, let the failsafe fire and read that line.
    for (const count of [4, -1, 'many', 2.5, 10001, 999999]) handler({ sender: electron._mockWin.webContents }, count);
    vi.useFakeTimers();
    try {
      armFailsafe(electron);
      vi.advanceTimersByTime(20000);
    } finally {
      vi.useRealTimers();
    }
    const failsafe = logLines(fs).find((l) => l.source === 'window:close-failsafe');
    expect(failsafe.message).toContain('(4 unsaved file(s)');
  });

  test('window-set-fullscreen applies only a strict boolean', async () => {
    const { electron } = await boot();
    const setFullScreen = vi.fn();
    electron._mockWin.setFullScreen = setFullScreen;
    const handler = onHandler(electron.ipcMain, 'window-set-fullscreen');
    handler({ sender: electron._mockWin.webContents }, true);
    handler({ sender: electron._mockWin.webContents }, 'true');
    expect(setFullScreen).toHaveBeenCalledTimes(2);
    expect(setFullScreen).toHaveBeenNthCalledWith(1, true);
    expect(setFullScreen).toHaveBeenNthCalledWith(2, false);
  });

  test('window-close-aborted clears an armed failsafe, and window-close-extend does not re-arm a cleared one', async () => {
    const { electron } = await boot();
    const sender = { sender: electron._mockWin.webContents };
    vi.useFakeTimers();
    try {
      armFailsafe(electron);
      onHandler(electron.ipcMain, 'window-close-aborted')(sender);
      onHandler(electron.ipcMain, 'window-close-extend')(sender);
      vi.advanceTimersByTime(60000);
      expect(electron._mockWin.close).not.toHaveBeenCalled();
      // Control: an armed failsafe that is not aborted does close the window.
      armFailsafe(electron);
      vi.advanceTimersByTime(20000);
      expect(electron._mockWin.close).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('context-menu echo channels ignore junk payloads and leave the real menu usable', async () => {
    const { electron } = await boot();
    const { nonce, index } = openLinkMenu(electron);
    expect(index).toBeGreaterThanOrEqual(0);
    const sender = { sender: electron._mockWin.webContents };
    onHandler(electron.ipcMain, 'context-menu:action')(sender, null);
    onHandler(electron.ipcMain, 'context-menu:action')(sender, { nonce: 7, index });
    onHandler(electron.ipcMain, 'context-menu:action')(sender, { nonce: 'cap-none', index: 0 });
    onHandler(electron.ipcMain, 'context-menu:closed')(sender, null);
    onHandler(electron.ipcMain, 'context-menu:closed')(sender, { nonce: 'cap-none' });
    expect(electron.shell.openExternal).not.toHaveBeenCalled();
    // The junk consumed nothing: the stashed menu still dispatches, exactly once.
    onHandler(electron.ipcMain, 'context-menu:action')(sender, { nonce, index });
    expect(electron.shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://example.com/');
  });

  test('native fullscreen state echoes to the renderer', async () => {
    const { electron } = await boot();
    const enter = onHandler(electron._mockWin, 'enter-full-screen');
    const leave = onHandler(electron._mockWin, 'leave-full-screen');
    enter();
    leave();
    const sends = electron._mockWin.webContents.send.mock.calls.filter((c) => c[0] === 'window-fullscreen-changed');
    expect(sends).toEqual([['window-fullscreen-changed', true], ['window-fullscreen-changed', false]]);
  });

  test('load failures and renderer crashes are logged, never thrown', async () => {
    const { electron, fs } = await boot();
    const wc = electron._mockWin.webContents;
    expect(() => onHandler(wc, 'did-fail-load')({}, -3, 'aborted', 'app://ui/x', true)).not.toThrow();
    expect(() => onHandler(wc, 'did-fail-provisional-load')({}, -3, 'aborted', 'app://ui/x', false)).not.toThrow();
    expect(() => onHandler(wc, 'render-process-gone')({}, { reason: 'oom' })).not.toThrow();
    const logged = logLines(fs).filter((l) => l.level === 'error').map((l) => [l.source, l.message]);
    expect(logged).toEqual(expect.arrayContaining([
      ['window:did-fail-load', '-3 aborted app://ui/x main=true'],
      ['window:did-fail-provisional-load', '-3 aborted app://ui/x main=false'],
      ['window:render-process-gone', expect.stringContaining('oom')],
    ]));
  });

  test('a webview attach is always prevented', async () => {
    const { electron } = await boot();
    const prevented = vi.fn();
    onHandler(electron._mockWin.webContents, 'will-attach-webview')({ preventDefault: prevented });
    expect(prevented).toHaveBeenCalled();
  });

  test('a destroyed window drops its context-menu stash entries', async () => {
    const { electron } = await boot();
    const sender = { sender: electron._mockWin.webContents };
    // Control: a menu dispatched before the window is destroyed does open the link.
    const live = openLinkMenu(electron);
    onHandler(electron.ipcMain, 'context-menu:action')(sender, live);
    expect(electron.shell.openExternal).toHaveBeenCalledTimes(1);
    const stale = openLinkMenu(electron);
    onHandler(electron._mockWin.webContents, 'destroyed')();
    onHandler(electron.ipcMain, 'context-menu:action')(sender, stale);
    expect(electron.shell.openExternal).toHaveBeenCalledTimes(1);
  });

  test('a display change re-clamps an off-screen window', async () => {
    const electron = buildMockElectron();
    const setBounds = vi.fn();
    bootstrap({ electron, fs: buildMockFs(), proc: buildMockProc(['node', 'src/main/index.js']) });
    await new Promise((r) => setTimeout(r, 20));
    electron._mockWin.setBounds = setBounds;
    electron._mockWin.getNormalBounds = () => ({ x: -5000, y: -5000, width: 1200, height: 800 });
    electron._mockWin.getBounds = () => ({ x: -5000, y: -5000, width: 1200, height: 800 });
    const centered = vi.fn();
    electron._mockWin.center = centered;
    electron.BrowserWindow.getAllWindows = vi.fn(() => [electron._mockWin]);
    electron._screenListeners['display-metrics-changed']();
    expect(centered).toHaveBeenCalled();
  });
});

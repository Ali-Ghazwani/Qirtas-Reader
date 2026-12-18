'use strict';

/**
 * portable-data.js — the portable Windows build keeps its data beside the .exe.
 *
 * electron-builder's portable stub sets PORTABLE_EXECUTABLE_DIR to the folder the .exe sits in;
 * the installer build, a dev run and Linux leave it unset and keep the usual userData folder.
 */

const DATA_DIR_NAME = 'Qirtas-Reader-data';

// What the stub sets as PORTABLE_EXECUTABLE_APP_FILENAME (product name, or package name).
const PORTABLE_APP_NAMES = new Set(['Qirtas Reader', 'qirtasreader']);

/** The portable data folder, or null when this is not the portable Windows build. Windows paths. */
function resolvePortableDataDir({ env = process.env, platform = process.platform } = {}) {
  const path = require('path').win32;
  const exeDir = env && env.PORTABLE_EXECUTABLE_DIR;
  if (platform !== 'win32' || typeof exeDir !== 'string' || !path.isAbsolute(exeDir)) return null;
  // Only this app's own stub. Another portable app that starts the installed one hands its
  // variables down, and the profile would move into that app's folder.
  if (!PORTABLE_APP_NAMES.has(env.PORTABLE_EXECUTABLE_APP_FILENAME)) return null;
  return path.join(exeDir, DATA_DIR_NAME);
}

/** Creates `dir` and proves a file can be written there. */
function probeWritable(fs, path, dir) {
  const probe = path.join(dir, `.write-probe-${process.pid}`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(probe, '');
    fs.unlinkSync(probe);
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = { DATA_DIR_NAME, probeWritable, resolvePortableDataDir };

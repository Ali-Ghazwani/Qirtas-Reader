'use strict';

/**
 * data-dirs.js — chooses the userData folder before anything reads it.
 *
 * - `--user-data-dir=` on the command line (the e2e lanes) wins: nothing changes.
 * - The portable build (a writable folder beside the .exe) keeps its data in that folder.
 * - Otherwise userData is the usual per-user folder.
 *
 * Nothing here may stop the app from starting.
 */

const { probeWritable, resolvePortableDataDir } = require('./portable-data');

function hasUserDataDirSwitch(argv) {
  return Array.isArray(argv) && argv.some((arg) => /^--user-data-dir=/.test(String(arg)));
}

/**
 * Call it before anything reads userData (crashReporter, the stores, the log). Returns the
 * portable folder in use, or null when userData is unchanged.
 */
function prepareDataDirs({ app, fs, env, platform, argv, path = require('path'), log = () => {} }) {
  try {
    if (hasUserDataDirSwitch(argv)) return null;
    const portableDir = resolvePortableDataDir({ env, platform });
    if (!portableDir) return null;
    if (probeWritable(fs, path, portableDir)) {
      app.setPath('userData', portableDir);
      return portableDir;
    }
    log(`portable data: ${portableDir} is not writable; using the usual userData folder`);
  } catch (err) {
    log(`portable data: ${err && err.message}`);
  }
  return null;
}

// The Windows AppUserModelID, build.appId in package.json. electron-builder stamps it on the
// NSIS shortcuts and setup.iss on the Inno ones; the window must carry the same ID.
const APP_USER_MODEL_ID = 'com.alighazwani.qirtasreader';

module.exports = { prepareDataDirs, hasUserDataDirSwitch, APP_USER_MODEL_ID };

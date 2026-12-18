/**
 * electron-builder `beforePack` hook with four fixes to electron-builder.
 *
 * First: stop the elevated NSIS setup from running an
 * uninstaller registered under HKCU.
 *
 * electron-builder's per-machine template reads `UninstallString` from HKCU and runs that
 * program with administrator rights. HKCU is writable without them, so anything running as
 * the user could name its own program there. This setup only ever installs per machine, so
 * there is no per-user copy of its own to remove. The template has no option for this, so the
 * block is removed from the installed copy before makensis reads it. A changed template stops
 * the build.
 *
 * Second: the NSIS 3.12 toolset starts makensis through a `.cmd` file on Windows, and cmd.exe
 * mangles the long arguments ("unterminated string"). The compiler beside it is started instead.
 *
 * Third: electron-builder adds the toolset's own plugin folder, which makensis already searches,
 * after the custom include has used a plugin from it. NSIS 3.12 rejects that
 * ("conflicts with a plugin in another directory"), so that one folder is not added again.
 *
 * Fourth: the 3.12 toolset carries a different `elevate.exe`. The setup keeps shipping the MIT one
 * that THIRD-PARTY-NOTICES.md lists.
 */
const fs = require('fs');
const path = require('path');

const BLOCK = /\$\{if\} \$installMode == "all"\r?\n\s*!insertmacro uninstallOldVersion HKEY_CURRENT_USER\r?\n\s*!insertmacro handleUninstallResult HKEY_CURRENT_USER\r?\n\$\{endIf\}/;
const MARK = '; HKCU uninstall removed by scripts/patch-nsis-template.js';

function patchInstallSection(source) {
  if (source.includes(MARK)) return source;
  if (!BLOCK.test(source)) throw new Error('electron-builder installSection.nsh changed: review scripts/patch-nsis-template.js');
  return source.replace(BLOCK, MARK);
}

function directCompiler(found) {
  if (!found.path.endsWith('makensis.cmd')) return found;
  const dir = path.join(path.dirname(found.path), 'windows');
  return { path: path.join(dir, 'makensis.exe'), env: { NSISDIR: dir } };
}

function isDefaultPluginDir(dir) {
  return /nsis-bundle-[^\\/]+[\\/]windows[\\/]Plugins[\\/][^\\/]+$/.test(dir);
}

function documentedElevate(lookUp) {
  return (_nsis, custom) => lookUp('0.0.0', custom);
}

let wrapped = false;

function beforePack() {
  if (!wrapped) {
    const toolset = require('app-builder-lib/out/toolsets/windows');
    const lookUp = toolset.getMakeNsisPath;
    toolset.getMakeNsisPath = async (...args) => directCompiler(await lookUp(...args));
    const { NsisScriptGenerator } = require('app-builder-lib/out/targets/nsis/nsisScriptGenerator');
    const addPluginDir = NsisScriptGenerator.prototype.addPluginDir;
    NsisScriptGenerator.prototype.addPluginDir = function skipDefault(arch, dir) {
      if (!isDefaultPluginDir(dir)) addPluginDir.call(this, arch, dir);
    };
    toolset.getNsisElevatePath = documentedElevate(toolset.getNsisElevatePath);
    wrapped = true;
  }
  const template = require.resolve('app-builder-lib/templates/nsis/installSection.nsh');
  const source = fs.readFileSync(template, 'utf8');
  const patched = patchInstallSection(source);
  if (patched !== source) fs.writeFileSync(template, patched);
}

exports.default = beforePack;
exports.patchInstallSection = patchInstallSection;
exports.directCompiler = directCompiler;
exports.documentedElevate = documentedElevate;
exports.isDefaultPluginDir = isDefaultPluginDir;

{ ============================================================================
  version-compare.test.pas — Pascal assertions for the production version &
  path logic in build/installer/scripts/version-check.pas and dir-validate.pas.

  Included by selftest.iss, which compiles these together with the REAL units
  and supplies the T_* assertion harness (T_EqInt / T_EqStr / T_True / T_False).
  This exercises the exact Pascal the installer runs — not a reimplementation.
  ============================================================================ }

procedure Test_CompareVersion;
begin
  T_EqInt('1.0.0 < 1.0.1',              CompareVersion('1.0.0', '1.0.1'), -1);
  T_EqInt('2.0.0 > 1.9.9',              CompareVersion('2.0.0', '1.9.9'),  1);
  T_EqInt('1.0.0 = 1.0.0',              CompareVersion('1.0.0', '1.0.0'),  0);
  T_EqInt('1.0.0-beta < 1.0.0',         CompareVersion('1.0.0-beta', '1.0.0'), -1);
  T_EqInt('1.0.0 > 1.0.0-beta',         CompareVersion('1.0.0', '1.0.0-beta'),  1);
  T_EqInt('1.0.10 > 1.0.9 (numeric)',   CompareVersion('1.0.10', '1.0.9'),  1);
  T_EqInt('1.2 = 1.2.0 (zero-pad)',     CompareVersion('1.2', '1.2.0'),     0);
  T_EqInt('v1.0.1 > v1.0.0 (strip v)',  CompareVersion('v1.0.1', 'v1.0.0'), 1);
  T_EqInt('alpha < beta (prerelease)',  CompareVersion('1.0.0-alpha', '1.0.0-beta'), -1);
  T_EqInt('alpha.1 < alpha.2',          CompareVersion('1.0.0-alpha.1', '1.0.0-alpha.2'), -1);
  { The cases the removed PowerShell mirror tests held, now against the real unit. }
  T_EqInt('V2.0.0 > 1.0.0 (strip V)',   CompareVersion('V2.0.0', '1.0.0'),  1);
  T_EqInt('v2.0.0 > 1.0.0',             CompareVersion('v2.0.0', '1.0.0'),  1);
  T_EqInt('1.0.0 < v2.0.0',             CompareVersion('1.0.0', 'v2.0.0'), -1);
  T_EqInt('build metadata ignored',     CompareVersion('1.0.0+abc', '1.0.0+xyz'), 0);
  T_EqInt('alpha = alpha',              CompareVersion('1.0.0-alpha', '1.0.0-alpha'), 0);
  T_EqInt('alpha.1 = alpha.1',          CompareVersion('1.0.0-alpha.1', '1.0.0-alpha.1'), 0);
  T_EqInt('alpha < alpha.1 (fields)',   CompareVersion('1.0.0-alpha', '1.0.0-alpha.1'), -1);
  T_EqInt('1 < alpha (numeric first)',  CompareVersion('1.0.0-1', '1.0.0-alpha'), -1);
  { Antisymmetry: each ordered pair compared the other way round. }
  T_EqInt('1.0.1 > 1.0.0',              CompareVersion('1.0.1', '1.0.0'),  1);
  T_EqInt('1.9.9 < 2.0.0',              CompareVersion('1.9.9', '2.0.0'), -1);
  T_EqInt('1.0.9 < 1.0.10',             CompareVersion('1.0.9', '1.0.10'), -1);
  T_EqInt('beta > alpha',               CompareVersion('1.0.0-beta', '1.0.0-alpha'), 1);
  T_EqInt('alpha.2 > alpha.1',          CompareVersion('1.0.0-alpha.2', '1.0.0-alpha.1'), 1);
  T_EqInt('alpha.1 > alpha (fields)',   CompareVersion('1.0.0-alpha.1', '1.0.0-alpha'), 1);
  T_EqInt('alpha > 1 (numeric first)',  CompareVersion('1.0.0-alpha', '1.0.0-1'), 1);
end;

procedure Test_DetermineInstallAction;
begin
  T_EqStr('empty -> fresh',  DetermineInstallAction('',      '1.0.0'), 'fresh');
  T_EqStr('equal -> same',   DetermineInstallAction('1.0.0', '1.0.0'), 'same');
  T_EqStr('older -> older',  DetermineInstallAction('0.9.0', '1.0.0'), 'older');
  T_EqStr('newer -> newer',  DetermineInstallAction('2.0.0', '1.0.0'), 'newer');
  T_EqStr('blank -> fresh',  DetermineInstallAction('   ',   '1.0.0'), 'fresh');
end;

{ One live install. Its own installer family upgrades it; a copy only the other
  family installed is refused, never upgraded over (that orphaned its registration). }
procedure Test_DecideFamilyAction;
begin
  T_EqStr('family: nothing -> fresh',           DecideFamilyAction('',      '',      '2.2.0'), 'fresh');
  T_EqStr('family: other only -> other-family', DecideFamilyAction('',      '2.1.0', '2.2.0'), 'other-family');
  T_EqStr('family: other only, same version',   DecideFamilyAction('',      '2.2.0', '2.2.0'), 'other-family');
  T_EqStr('family: own older -> older',         DecideFamilyAction('2.1.0', '',      '2.2.0'), 'older');
  T_EqStr('family: own wins over other',        DecideFamilyAction('2.1.0', '2.0.0', '2.2.0'), 'older');
  T_EqStr('family: own same -> same',           DecideFamilyAction('2.2.0', '2.1.0', '2.2.0'), 'same');
  T_EqStr('family: own newer -> newer',         DecideFamilyAction('3.0.0', '',      '2.2.0'), 'newer');
  T_EqStr('family: blank values -> fresh',      DecideFamilyAction('  ',    '  ',    '2.2.0'), 'fresh');
  T_EqStr('family: blank own, other set',       DecideFamilyAction('  ',    '2.1.0', '2.2.0'), 'other-family');
end;

{ Find a drive letter (D..Z) with no filesystem root, so the "non-existent
  drive" assertion is deterministic even on machines that happen to have an X:
  drive (mapped share, USB, RAM disk). Returns '' if every letter exists. }
function FirstAbsentDriveLetter: string;
var
  C: Integer;
begin
  Result := '';
  for C := Ord('D') to Ord('Z') do
    if not DirExists(Chr(C) + ':\') then
    begin
      Result := Chr(C);
      Exit;
    end;
end;

procedure Test_IsValidPath;
var
  L: string;
begin
  T_True ('valid Program Files path',       IsValidPath('C:\Program Files\Qirtas Reader'));
  T_False('drive root C:\ rejected',        IsValidPath('C:\'));
  T_False('trailing backslash rejected',    IsValidPath('C:\Qirtas Reader\'));
  T_False('empty rejected',                 IsValidPath(''));

  L := FirstAbsentDriveLetter;
  if L <> '' then
    T_False('nonexistent drive ' + L + ':\ rejected', IsValidPath(L + ':\Qirtas Reader'))
  else
    T_Log('SKIP nonexistent-drive test (no absent drive letter D..Z)');

  { The cases the removed PowerShell mirror tests held. }
  T_False('blank rejected',                 IsValidPath('    '));
  T_False('bare drive C: rejected',         IsValidPath('C:'));
  T_False('too short a\b rejected',         IsValidPath('a\b'));
  T_True ('existing-drive folder valid',    IsValidPath('C:\Apps\Qirtas Reader'));
  T_True ('UNC path valid',                 IsValidPath('\\server\share\Qirtas Reader'));
  { 'تطبيق' as code points: this file has no BOM, so a literal would not survive ISCC. }
  T_True ('Arabic folder valid',            IsValidPath('C:\' + #$062A#$0637#$0628#$064A#$0642 + '\Qirtas Reader'));
  { DV_MAX_PATH_LEN is 200: 199 characters pass, 200 do not. }
  T_True ('199 characters valid',           IsValidPath('C:\' + StringOfChar('a', 196)));
  T_False('200 characters rejected',        IsValidPath('C:\' + StringOfChar('a', 197)));
end;

procedure Test_ValidateInstallDir;
var
  Msg: string;
begin
  T_False('validate: drive root rejected',  ValidateInstallDir('C:\', Msg));
  T_True ('validate: drive root message',   Msg <> '');
  T_False('validate: empty rejected',       ValidateInstallDir('', Msg));
  T_True ('validate: empty message',        Msg <> '');
  T_False('validate: trailing \ rejected',  ValidateInstallDir('C:\Qirtas Reader\', Msg));
  T_False('validate: 200 chars rejected',   ValidateInstallDir('C:\' + StringOfChar('a', 197), Msg));
  T_True ('validate: too-long message',     Pos('shorter than 200', Msg) > 0);
  { No drive letter: the free-space check is skipped (fails open). }
  T_True ('validate: UNC accepted',         ValidateInstallDir('\\server\share\Qirtas Reader', Msg));
  T_True ('validate: UNC no message',       Msg = '');
  { The 250 MB threshold, without depending on this machine's free space. }
  T_True ('space: exactly 250 MB enough',   DV_HasEnoughSpace(Int64(250) * 1024 * 1024));
  T_False('space: 1 byte below not enough', DV_HasEnoughSpace(Int64(250) * 1024 * 1024 - 1));
  T_False('space: 0 bytes not enough',      DV_HasEnoughSpace(0));
end;

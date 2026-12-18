{ ============================================================================
  registry.test.pas — the real ARP DisplayVersion reads in version-check.pas,
  against the real registry. #included by selftest.iss.

  Writes only under a throwaway HKCU key (no elevation needed) and removes it
  afterwards. Per-machine reads are checked by planting the key in HKCU only:
  a per-machine setup must not see it (a user-writable spoof). A per-user read
  ignoring HKLM cannot be planted without elevation, so it is not covered here.
  ============================================================================ }

const
  REG_TEST_ROOT = 'Software\Qirtas-SelfTest';

procedure Test_Registry;
var
  Key, LocKey, AppDir: string;
begin
  RegDeleteKeyIncludingSubkeys(HKCU, REG_TEST_ROOT);
  Key := REG_TEST_ROOT + '\' + GetDateTimeString('yyyymmddhhnnsszzz', #0, #0);
  LocKey := Key + '-location';
  try

  { GetPresentInstalledVersion: a version counts only with its program on disk. }
  AppDir := ExpandConstant('{tmp}\qirtas-selftest-app');
  ForceDirectories(AppDir);
  T_EqStr('present: missing key -> empty', GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '');
  RegWriteStringValue(HKCU, Key, 'Publisher', 'Ali Ghazwani');
  T_EqStr('present: no DisplayVersion -> empty', GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '');
  RegWriteStringValue(HKCU, Key, 'DisplayVersion', '2.5.0');
  T_EqStr('present: no InstallLocation -> empty', GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '');
  RegWriteStringValue(HKCU, LocKey, 'InstallLocation', AppDir);
  T_EqStr('present: program missing -> empty', GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '');
  SaveStringToFile(AddBackslash(AppDir) + 'app.exe', 'stub', False);

  { The decision fed by the real read. }
  RegWriteStringValue(HKCU, Key, 'DisplayVersion', '1.0.0');
  T_EqStr('reg: 1.0.0 vs 1.0.0 -> same',  DetermineInstallAction(GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '1.0.0'), 'same');
  RegWriteStringValue(HKCU, Key, 'DisplayVersion', '0.9.0');
  T_EqStr('reg: 0.9.0 vs 1.0.0 -> older', DetermineInstallAction(GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '1.0.0'), 'older');
  RegWriteStringValue(HKCU, Key, 'DisplayVersion', '2.5.0');
  T_EqStr('reg: 2.5.0 vs 1.0.0 -> newer', DetermineInstallAction(GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '1.0.0'), 'newer');

  T_EqStr('present: program there -> version', GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '2.5.0');
  T_EqStr('present: per-machine ignores an HKCU spoof', GetPresentInstalledVersion(Key, LocKey, 'app.exe', True), '');
  T_EqStr('present: any hive finds HKCU', GetPresentInstalledVersionAnyHive(Key, LocKey, 'app.exe'), '2.5.0');
  T_EqStr('present: another program name -> empty', GetPresentInstalledVersion(Key, LocKey, 'other.exe', False), '');
  finally
    RegDeleteKeyIncludingSubkeys(HKCU, REG_TEST_ROOT);
  end;
  T_EqStr('reg: cleaned up', GetPresentInstalledVersion(Key, LocKey, 'app.exe', False), '');
end;

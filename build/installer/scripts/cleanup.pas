{ ============================================================================
  cleanup.pas  —  Complete uninstall cleanup.

  Included into the [Code] section of setup.iss. Invoked from
  CurUninstallStepChanged(usPostUninstall). Its target lists are pinned by
  tests/installer/installer-security.test.ps1, which reads this file.

  NOTE on user-data scope: cleanup intentionally resolves AppData for the
  Windows account running the uninstaller. It never enumerates other profiles.
  ============================================================================ }

{ Delete a directory tree if it exists (files + subdirs). Safe no-op if absent. }
procedure CU_DelTree(const Path: string);
begin
  if (Path <> '') and DirExists(Path) then
    DelTree(Path, True, True, True);
end;

{ Delete a single file if it exists. Safe no-op if absent. }
procedure CU_DelFile(const Path: string);
begin
  if (Path <> '') and FileExists(Path) then
    DeleteFile(Path);
end;

{ Delete a folder tree and return its path if it survived, else empty. }
function CU_DeleteAndCheck(const Path: string): string;
begin
  CU_DelTree(Path);
  if DirExists(Path) then
    Result := Path
  else
    Result := '';
end;

procedure CU_AddFailure(var Failures: string; const Path: string);
begin
  if Path = '' then
    Exit;
  if Failures = '' then
    Failures := Path
  else
    Failures := Failures + #13#10 + Path;
end;

{ Remove the fixed per-user data folders Qirtas Reader writes to.

  The app persists ALL of its state via Electron app.getPath('userData') =
  %APPDATA%\qirtasreader (roaming): settings, recent paths, filesystem grants,
  local logs, window/zoom/theme state, and Chromium profile storage. The local
  folder of the same name holds its caches.
  User-authored Markdown remains wherever the user saved it and is never an
  installer cleanup target. The portable .exe keeps its data in a
  Qirtas-Reader-data folder beside itself (src/main/portable-data.js); no
  installer creates or removes that folder.

  KeepUserData:
    True  -> keep all app-data targets.
    False -> remove both fixed current-account targets. }
function DeleteUserData(KeepUserData: Boolean): string;
var
  RoamDir, LocalDir: string;
begin
  Result := '';
  if KeepUserData then
    Exit;

  RoamDir := ExpandConstant('{userappdata}\qirtasreader');
  LocalDir := ExpandConstant('{localappdata}\qirtasreader');

  CU_AddFailure(Result, CU_DeleteAndCheck(RoamDir));
  CU_AddFailure(Result, CU_DeleteAndCheck(LocalDir));
end;

{ Remove shortcuts, the Start-menu folder and file-association registry keys.
  Each delete is a safe no-op when the target is absent, and the HKA-written file
  associations are also covered by [Registry] uninsdeletekey; this is
  belt-and-braces and also clears the opposite hive. }
procedure CleanupArtifacts;
begin
  { Desktop shortcuts for both per-user and all-users layouts. }
  CU_DelFile(ExpandConstant('{userdesktop}\Qirtas Reader.lnk'));
  CU_DelFile(ExpandConstant('{commondesktop}\Qirtas Reader.lnk'));

  { Start-menu program group. }
  CU_DelTree(ExpandConstant('{autoprograms}\Qirtas Reader'));
  CU_DelTree(ExpandConstant('{commonprograms}\Qirtas Reader'));

  { File-association verbs ('Open with Qirtas Reader') in both hives. }
  RegDeleteKeyIncludingSubkeys(HKLM, 'Software\Classes\.md\shell\Open with Qirtas Reader');
  RegDeleteKeyIncludingSubkeys(HKCU, 'Software\Classes\.md\shell\Open with Qirtas Reader');
  RegDeleteKeyIncludingSubkeys(HKLM, 'Software\Classes\.markdown\shell\Open with Qirtas Reader');
  RegDeleteKeyIncludingSubkeys(HKCU, 'Software\Classes\.markdown\shell\Open with Qirtas Reader');

  { App-owned ProgID, its New-menu key and named OpenWithProgids values. The .md
    default goes only while it still names the app; .markdown's default stays. }
  RegDeleteKeyIncludingSubkeys(HKLM, 'Software\Classes\Qirtas.Reader.Markdown');
  RegDeleteKeyIncludingSubkeys(HKCU, 'Software\Classes\Qirtas.Reader.Markdown');
  RegDeleteKeyIncludingSubkeys(HKLM, 'Software\Classes\.md\Qirtas.Reader.Markdown');
  RegDeleteKeyIncludingSubkeys(HKCU, 'Software\Classes\.md\Qirtas.Reader.Markdown');
  FC_ReleaseDefault(HKLM, 'Software\Classes\.md', 'Qirtas.Reader.Markdown');
  FC_ReleaseDefault(HKCU, 'Software\Classes\.md', 'Qirtas.Reader.Markdown');
  RegDeleteValue(HKLM, 'Software\Classes\.md\OpenWithProgids', 'Qirtas.Reader.Markdown');
  RegDeleteValue(HKCU, 'Software\Classes\.md\OpenWithProgids', 'Qirtas.Reader.Markdown');
  RegDeleteValue(HKLM, 'Software\Classes\.markdown\OpenWithProgids', 'Qirtas.Reader.Markdown');
  RegDeleteValue(HKCU, 'Software\Classes\.markdown\OpenWithProgids', 'Qirtas.Reader.Markdown');
end;

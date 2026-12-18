{ ============================================================================
  file-class.pas — the .md default ProgID, which Explorer's New menu needs.

  Explorer lists "New > Markdown Document" only when the .md key names a ProgID
  (its default value) and that ProgID has a ShellNew key under .md. Setup claims
  the .md default only while no other program holds it, and the uninstaller
  removes it only while it still names this app. A default app the user picked
  in Windows (UserChoice) is never touched.
  ============================================================================ }

{ True when Current is empty or already names ProgId: claiming it takes nothing
  from another program. }
function FC_IsFree(const Current, ProgId: string): Boolean;
begin
  Result := (Current = '') or (CompareText(Current, ProgId) = 0);
end;

{ The [Registry] Check for the .md default: reads the merged HKCR view, so a
  default held in either hive counts. }
function FC_ExtensionIsFree(const Ext, ProgId: string): Boolean;
var
  Current: string;
begin
  if not RegQueryStringValue(HKCR, Ext, '', Current) then
    Current := '';
  Result := FC_IsFree(Current, ProgId);
end;

{ Uninstall: removes the extension's default only while it still names ProgId.
  The extension key and its other values stay. }
procedure FC_ReleaseDefault(const Root: Integer; const Key, ProgId: string);
var
  Current: string;
begin
  if RegQueryStringValue(Root, Key, '', Current) and (CompareText(Current, ProgId) = 0) then
    RegDeleteValue(Root, Key, '');
end;

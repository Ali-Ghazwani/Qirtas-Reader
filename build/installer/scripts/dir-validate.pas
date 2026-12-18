{ ============================================================================
  dir-validate.pas  —  Install-directory validation.

  Pure path-shape logic in IsValidPath(). ValidateInstallDir() adds the disk-space
  check and a user-facing message (English or Arabic, from messages.iss); it
  is called from NextButtonClick() on the directory page in setup.iss, which a
  silent install passes through as well
  (there the message goes to the log and Setup exits non-zero).

  Rules:
    - free space >= 250 MB on the target drive
    - path length < 200 characters
    - no trailing backslash
    - reject drive roots ('C:\') and non-existent drives ('X:\...')
  ============================================================================ }

const
  DV_MIN_FREE_MB  = 250;
  DV_MAX_PATH_LEN = 200;

{ True when the drive of Path (e.g. 'C:') exists as a filesystem root. }
function DV_DriveExists(const Path: string): Boolean;
var
  Drive: string;
begin
  Drive := ExtractFileDrive(Path);     { 'C:'  for 'C:\Foo'; '' for UNC/relative }
  if Drive = '' then
  begin
    { UNC path (\\server\share) — accept; DirExists check below is unreliable
      for the bare root, so treat shape as valid here. }
    Result := (Copy(Trim(Path), 1, 2) = '\\');
    Exit;
  end;
  Result := DirExists(Drive + '\');
end;

{ True when FreeBytes meets the minimum free space. Kept apart from the disk query
  so the self-test can check the threshold without this machine's free space. }
function DV_HasEnoughSpace(const FreeBytes: Int64): Boolean;
begin
  Result := FreeBytes >= Int64(DV_MIN_FREE_MB) * 1024 * 1024;
end;

{ Pure path-shape validation (no disk-space I/O). Unicode-safe: Length() counts
  characters, so Arabic/Chinese folder names validate correctly. }
function IsValidPath(const Path: string): Boolean;
var
  P: string;
begin
  P := Trim(Path);
  Result := False;
  if P = '' then Exit;
  if Length(P) >= DV_MAX_PATH_LEN then Exit;     { too long }
  if P[Length(P)] = '\' then Exit;               { trailing backslash }
  if Length(P) < 4 then Exit;                    { too short — also rejects 'C:' and 'C:\' roots }

  { Drive-letter form 'X:\...': reject non-existent drives. (Bare roots such as
    'C:\' are already rejected above by the trailing-backslash / length checks.) }
  if (Length(P) >= 2) and (P[2] = ':') then
  begin
    if not DV_DriveExists(P) then Exit;          { 'X:\...' — drive not present }
  end;

  Result := True;
end;

{ Full validation used by the wizard. Returns False and fills Msg on failure. }
function ValidateInstallDir(const Path: string; var Msg: string): Boolean;
var
  FreeBytes, TotalBytes: Int64;
  Drive, P: string;
begin
  Result := False;
  Msg := '';
  P := Trim(Path);

  if P = '' then
  begin
    Msg := CustomMessage('QirtasDirEmpty');
    Exit;
  end;
  if Length(P) >= DV_MAX_PATH_LEN then
  begin
    Msg := FmtMessage(CustomMessage('QirtasDirTooLong'), [IntToStr(DV_MAX_PATH_LEN)]);
    Exit;
  end;
  if P[Length(P)] = '\' then
  begin
    Msg := CustomMessage('QirtasDirTrailing');
    Exit;
  end;
  if not IsValidPath(P) then
  begin
    Msg := CustomMessage('QirtasDirInvalid');
    Exit;
  end;

  { Free-space check FAILS OPEN: if the drive can't be read (GetSpaceOnDisk64
    returns False) or the path has no drive letter (UNC), we do NOT block the
    install. }
  Drive := ExtractFileDrive(P);
  if Drive <> '' then
  begin
    if GetSpaceOnDisk64(Drive + '\', FreeBytes, TotalBytes) then
    begin
      if not DV_HasEnoughSpace(FreeBytes) then
      begin
        Msg := FmtMessage(CustomMessage('QirtasDirSpace'), [Drive, IntToStr(DV_MIN_FREE_MB)]);
        Exit;
      end;
    end;
  end;

  Result := True;
end;

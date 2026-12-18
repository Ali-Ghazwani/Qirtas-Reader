; ============================================================================
;  Qirtas Reader — pinned Inno Setup 6.3.3 installer
;  Compiler: ISCC.exe   |   Output: dist\Qirtas-Reader-<ver>-Windows-Inno-x64.exe   |   x64-only
;
;  Build:   build\installer\build-installer.ps1 (the only supported entry point)
;
;  The product name is "Qirtas Reader" (matches package.json productName /
;  appId com.alighazwani.qirtasreader / the bundled Qirtas Reader.exe),
;  published by Ali Ghazwani.
; ============================================================================

; ---- Version (mandatory from the build script: /DAppVersion=x.y.z) ----------
#ifndef AppVersion
  #error The installer version must be supplied via /DAppVersion by build\installer\build-installer.ps1.
#endif

; ---- Verified source --------------------------------------------------------
; build-installer.ps1 creates and hashes a clean staging tree that exactly
; matches source-manifest-policy.json. Direct compilation is intentionally
; rejected so an ambient recursive source directory cannot be packaged.
#ifndef VerifiedStaging
  #error Use build/installer/build-installer.ps1 to compile a verified payload.
#endif
#ifndef SourceDir
  #error The verified staging directory was not supplied.
#endif

; ---- Stable identity --------------------------------------------------------
; The AppId GUID below also appears (single-brace form) in the [Code] constant
; UNINSTALL_KEY. If you ever regenerate it, change BOTH places.
#define RawGuidNoBrace "5A4EA789-8742-4354-9CFD-204F4228FE8C"
#define MyAppName      "Qirtas Reader"
#define MyAppExe       "Qirtas Reader.exe"
#define MyPublisher    "Ali Ghazwani"
#define MyAppURL       "https://github.com/Ali-Ghazwani/Qirtas-Reader"

[Setup]
; AppId emits as {5A4EA789-...}; the {{ escapes a literal '{' and ISPP fills the GUID.
AppId={{{#RawGuidNoBrace}}
AppName={#MyAppName}
AppVersion={#AppVersion}
AppVerName={#MyAppName} {#AppVersion}
AppPublisher={#MyPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
VersionInfoVersion={#AppVersion}
VersionInfoProductName={#MyAppName}
VersionInfoCompany={#MyPublisher}

; ---- Install location (force the directory page; allow Browse override) -----
DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableDirPage=no
DisableProgramGroupPage=auto
AllowNoIcons=yes
UsePreviousAppDir=yes

; ---- License page (accept/refuse) — repo-root MIT text, English binding ----
LicenseFile=..\..\LICENSE

; ---- Privileges: admin (per-machine) by default; /CURRENTUSER & dialog allowed
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=commandline dialog

; ---- Platform gate: x64 ONLY, Windows 10 22H2 (build 19045) and Windows 11 --
; "x64compatible" alone would also admit Arm64 Win11 (x64-via-emulation); the
; spec is x64-only, so Arm64 is explicitly excluded. To permit Arm64 emulation
; instead, drop "and not arm64" from both directives.
ArchitecturesAllowed=x64compatible and not arm64
ArchitecturesInstallIn64BitMode=x64compatible and not arm64
MinVersion=10.0.19045

; ---- ARP / Windows "Installed apps" entry -----------------------------------
UninstallDisplayName={#MyAppName}
UninstallDisplayIcon={app}\{#MyAppExe}

; ---- Output -----------------------------------------------------------------
; Build-installer.ps1 sets the output folder with /O and passes this same name with /F;
; a direct ISCC run stops at the #error above.
OutputBaseFilename=Qirtas-Reader-{#AppVersion}-Windows-Inno-x64
SetupIconFile=assets\icon.ico
WizardImageFile=assets\wizard-banner.bmp
WizardSmallImageFile=assets\wizard-small.bmp
WizardStyle=modern
Compression=lzma2/max
SolidCompression=yes
ChangesAssociations=yes
; Warn (and offer a clean close) when the app is running, via the Restart Manager.
CloseApplications=yes
; English or Arabic from the Windows UI language, never a language dialog.
ShowLanguageDialog=no
LanguageDetectionMethod=uilanguage
#ifdef ReleaseSigning
SignTool=qirtas
SignedUninstaller=yes
#endif
; Inno Setup 6 scripts are always Unicode -> non-ASCII (Arabic/Chinese) install
; paths and folder names are handled correctly end-to-end.

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ar"; MessagesFile: "compiler:Default.isl,ar.isl"

#include "messages.iss"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"
Name: "associatemd";  Description: "{cm:QirtasTaskAssociate}"

[Files]
; This recursion is confined to the freshly-created, exact-manifest staging tree.
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
; The shortcuts carry the AppUserModelID the app sets on Windows (build.appId), so a pinned
; shortcut and the running window share one taskbar button, as with the NSIS install.
Name: "{group}\{#MyAppName}";              Filename: "{app}\{#MyAppExe}"; IconFilename: "{app}\{#MyAppExe}"; AppUserModelID: "com.alighazwani.qirtasreader"
Name: "{group}\{cm:QirtasUninstallShortcut,{#MyAppName}}"; Filename: "{uninstallexe}"
Name: "{autodesktop}\{#MyAppName}";        Filename: "{app}\{#MyAppExe}"; IconFilename: "{app}\{#MyAppExe}"; AppUserModelID: "com.alighazwani.qirtasreader"; Tasks: desktopicon

[Registry]
; --- Optional, non-destructive .md / .markdown registration -----------------
; The app-owned ProgID supplies the dedicated document icon and Open-with entry.
; Explorer lists New > Markdown Document only when .md names a ProgID with a ShellNew
; key, so .md's default is set to the app's ProgID while no other program holds it
; (file-class.pas). .markdown's default and the user's own pick (UserChoice) stay.
Root: HKA; Subkey: "Software\Classes\Qirtas.Reader.Markdown"; ValueType: string; ValueName: ""; ValueData: "Markdown Document"; Flags: uninsdeletekey; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\Qirtas.Reader.Markdown\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: "{app}\resources\markdown-file-icon.ico,0"; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\Qirtas.Reader.Markdown\shell"; ValueType: string; ValueName: ""; ValueData: "open"; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\Qirtas.Reader.Markdown\shell\open"; ValueType: string; ValueName: ""; ValueData: "Open with {#MyAppName}"; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\Qirtas.Reader.Markdown\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExe}"" ""%1"""; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\.md\OpenWithProgids"; ValueType: string; ValueName: "Qirtas.Reader.Markdown"; ValueData: ""; Flags: uninsdeletevalue; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\.markdown\OpenWithProgids"; ValueType: string; ValueName: "Qirtas.Reader.Markdown"; ValueData: ""; Flags: uninsdeletevalue; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\.md"; ValueType: string; ValueName: ""; ValueData: "Qirtas.Reader.Markdown"; Tasks: associatemd; Check: FC_ExtensionIsFree('.md', 'Qirtas.Reader.Markdown')
Root: HKA; Subkey: "Software\Classes\.md\Qirtas.Reader.Markdown\ShellNew"; ValueType: string; ValueName: "NullFile"; ValueData: ""; Flags: uninsdeletekey; Tasks: associatemd

; Retain the explicit context-menu verbs for classic and current Explorer menus.
Root: HKA; Subkey: "Software\Classes\.md\shell\Open with {#MyAppName}"; ValueType: string; ValueName: ""; ValueData: "Open with {#MyAppName}"; Flags: uninsdeletekey; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\.md\shell\Open with {#MyAppName}"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\resources\markdown-file-icon.ico,0"; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\.md\shell\Open with {#MyAppName}\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExe}"" ""%1"""; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\.markdown\shell\Open with {#MyAppName}"; ValueType: string; ValueName: ""; ValueData: "Open with {#MyAppName}"; Flags: uninsdeletekey; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\.markdown\shell\Open with {#MyAppName}"; ValueType: string; ValueName: "Icon"; ValueData: "{app}\resources\markdown-file-icon.ico,0"; Tasks: associatemd
Root: HKA; Subkey: "Software\Classes\.markdown\shell\Open with {#MyAppName}\command"; ValueType: string; ValueName: ""; ValueData: """{app}\{#MyAppExe}"" ""%1"""; Tasks: associatemd
[UninstallDelete]
; The app writes nothing into its program directory (its logs are in <userData>\logs).
; User-data folders are removed conditionally in [Code] (app-data choice),
; never here, because [UninstallDelete] is unconditional.
Type: dirifempty;     Name: "{app}"

[Run]
Filename: "{app}\{#MyAppExe}"; Description: "{cm:LaunchProgram,{#MyAppName}}"; Flags: nowait postinstall skipifsilent

; ============================================================================
[Code]
#include "scripts\version-check.pas"
#include "scripts\dir-validate.pas"
#include "scripts\file-class.pas"
#include "scripts\cleanup.pas"

const
  { Single-brace form of AppId — keep the GUID in sync with [Setup] AppId above. }
  UNINSTALL_KEY = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{5A4EA789-8742-4354-9CFD-204F4228FE8C}_is1';
  { electron-builder NSIS uninstall key — the UUID v5 of the appId
    'com.alighazwani.qirtasreader', which package.json pins as nsis.guid. Lets THIS
    installer detect an app already installed by the electron-builder NSIS installer, only
    to refuse installing over it (one live install). Verify with:
    reg query HKLM\...\Uninstall /s /f "Qirtas Reader" }
  EB_NSIS_KEY   = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\9a8cd1d9-6918-5384-abd6-aea46f3c8ba7';
  { Where electron-builder records that install's folder (its INSTALL_REGISTRY_KEY). }
  EB_INSTALL_KEY = 'Software\9a8cd1d9-6918-5384-abd6-aea46f3c8ba7';
  APP_VERSION   = '{#AppVersion}';

var
  gKeepUserData: Boolean;
  gCleanupFailures: string;
  gAppOnlyRadio: TNewRadioButton;
  gDeleteDataRadio: TNewRadioButton;
  gAppOnlyNote: TNewStaticText;
  gDeleteDataNote: TNewStaticText;
  gActionButton: TNewButton;

{ --- Detect this installer's own install only in the registry hive appropriate to
      this setup's privilege mode. Registry command strings are never read or executed. }
function DetectOwnInstall: string;
begin
  Result := GetPresentInstalledVersion(UNINSTALL_KEY, UNINSTALL_KEY, '{#MyAppExe}', IsAdminInstallMode);
end;

{ An install by the NSIS installer, in either hive. It only ever refuses. }
function DetectOtherInstall: string;
begin
  Result := GetPresentInstalledVersionAnyHive(EB_NSIS_KEY, EB_INSTALL_KEY, '{#MyAppExe}');
end;

{ This installer's own copy, installed for the other scope (all users vs the
  current user). Installing for this scope would add a second Installed apps row. }
function DetectOwnOtherScopeInstall: string;
begin
  Result := GetPresentInstalledVersion(UNINSTALL_KEY, UNINSTALL_KEY, '{#MyAppExe}', not IsAdminInstallMode);
end;

{ --- MANDATORY version detection before any file copy. --------------------- }
function InitializeSetup: Boolean;
var
  Installed, Other, OtherSetup, Action: string;
  Choice: Integer;
  ErrorCode: Integer;
begin
  Result := True;
  Installed := DetectOwnInstall;
  Other := '';
  OtherSetup := '';
  if Installed = '' then
  begin
    Other := DetectOtherInstall;
    OtherSetup := CustomMessage('QirtasOtherSetupNsis');
    if Other = '' then
    begin
      Other := DetectOwnOtherScopeInstall;
      OtherSetup := CustomMessage('QirtasOtherSetupScope');
    end;
  end;
  Action := DecideFamilyAction(Installed, Other, APP_VERSION);
  Log(Format('Version check: installed="%s" other-installer="%s" setup="%s" action=%s', [Installed, Other, APP_VERSION, Action]));

  if Action = 'fresh' then
    Exit;                                   { nothing installed — proceed }

  { One live install. Installing over a copy another setup registered left that
    registration orphaned in Installed apps, so the user removes it first. }
  if Action = 'other-family' then
  begin
    Log('Refusing to install: {#MyAppName} ' + Other + ' is installed by ' +
        OtherSetup + '. Remove it in Installed apps first.');
    if not WizardSilent then
    begin
      Choice := TaskDialogMsgBox(
        FmtMessage(CustomMessage('QirtasOtherTitle'), [Other, OtherSetup]),
        CustomMessage('QirtasOtherBody'),
        mbError, MB_OKCANCEL, [CustomMessage('QirtasOpenInstalledApps')], 0);  { one label — see below }
      if Choice = IDOK then
        ShellExec('open', 'ms-settings:appsfeatures', '', '', SW_SHOWNORMAL, ewNoWait, ErrorCode);
    end;
    Result := False;
    Exit;
  end;

  if Action = 'same' then
  begin
    if WizardSilent then
      Exit;                                 { silent: reinstall/repair over the top }
    { ONE label only. With MB_OKCANCEL, Inno renders Cancel as a TaskDialog COMMON
      button that never takes a custom label: TaskDialog.pas sets ButtonIDs := [IDOK]
      and then fails with "Invalid ButtonLabels" unless Length(ButtonLabels) = 1. }
    Choice := TaskDialogMsgBox(
      FmtMessage(CustomMessage('QirtasSameTitle'), [Installed]),
      CustomMessage('QirtasSameBody'),
      mbConfirmation, MB_OKCANCEL, [CustomMessage('QirtasRepair')], 0);
    Result := (Choice = IDOK);
    Exit;
  end;

  if Action = 'newer' then
  begin
    if WizardSilent then
    begin
      Log('Refusing silent downgrade (installed ' + Installed +
          ' > setup ' + APP_VERSION + ').');
      Result := False;                      { never silently downgrade }
      Exit;
    end;
    Choice := TaskDialogMsgBox(
      CustomMessage('QirtasNewerTitle'),
      FmtMessage(CustomMessage('QirtasNewerBody'), [Installed, APP_VERSION]),
      mbCriticalError, MB_OKCANCEL, [CustomMessage('QirtasForceDowngrade')], 0);  { one label — see above }
    Result := (Choice = IDOK);
    Exit;
  end;

  { Action = 'older'  ->  upgrade in place. }
  if not WizardSilent then
    TaskDialogMsgBox(
      CustomMessage('QirtasUpgradeTitle'),
      FmtMessage(CustomMessage('QirtasUpgradeBody'), [Installed, APP_VERSION]),
      mbInformation, MB_OK, [], 0);
  Result := True;
end;

{ --- Validate the chosen directory when leaving the Select-Dir page. -------- }
function NextButtonClick(CurPageID: Integer): Boolean;
var
  Msg: string;
begin
  Result := True;
  if CurPageID = wpSelectDir then
  begin
    if not ValidateInstallDir(WizardDirValue, Msg) then
    begin
      { /SUPPRESSMSGBOXES does not cover a [Code] MsgBox, so a silent install with a
        rejected /DIR would wait forever on a box nobody sees. Log it and stop instead:
        Setup then exits with a non-zero code. }
      if WizardSilent then
        Log('Refusing the install directory: ' + Msg)
      else
        MsgBox(Msg, mbError, MB_OK);
      Result := False;                      { stay on the page }
    end;
  end;
end;

{ --- Uninstall: offer app-only, full-cleanup, or cancel up front. ------------ }
function HasCommandLineParam(const Expected: string): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
  begin
    if CompareText(ParamStr(I), Expected) = 0 then
    begin
      Result := True;
      Exit;
    end;
  end;
end;

procedure UpdateUninstallChoice;
begin
  gActionButton.Caption := CustomMessage('QirtasUninstall');
  if gDeleteDataRadio.Checked then
  begin
    gKeepUserData := False;
    gDeleteDataRadio.Font.Color := clRed;
    gDeleteDataRadio.Font.Style := [fsBold];
    gDeleteDataNote.Font.Color := clRed;
    gAppOnlyRadio.Font.Color := clWindowText;
    gAppOnlyRadio.Font.Style := [];
    gAppOnlyNote.Font.Color := clGrayText;
  end
  else
  begin
    gKeepUserData := True;
    gAppOnlyRadio.Font.Color := clHighlight;
    gAppOnlyRadio.Font.Style := [fsBold];
    gAppOnlyNote.Font.Color := clHighlight;
    gDeleteDataRadio.Font.Color := clWindowText;
    gDeleteDataRadio.Font.Style := [];
    gDeleteDataNote.Font.Color := clGrayText;
  end;
end;

procedure UninstallChoiceChanged(Sender: TObject);
begin
  UpdateUninstallChoice;
end;

function ShowUninstallChoiceForm: Boolean;
var
  Form: TSetupForm;
  Heading, Intro, SafetyNote: TNewStaticText;
  CancelButton: TNewButton;
begin
  Form := CreateCustomForm();
  try
    Form.Caption := CustomMessage('QirtasUninstallFormCaption');
    Form.ClientWidth := ScaleX(520);
    Form.ClientHeight := ScaleY(330);
    Form.Position := poScreenCenter;

    Heading := TNewStaticText.Create(Form);
    Heading.Parent := Form;
    Heading.Left := ScaleX(28);
    Heading.Top := ScaleY(24);
    Heading.Width := ScaleX(464);
    Heading.Height := ScaleY(28);
    Heading.Caption := CustomMessage('QirtasChooseHeading');
    Heading.Font.Size := 14;
    Heading.Font.Style := [fsBold];

    Intro := TNewStaticText.Create(Form);
    Intro.Parent := Form;
    Intro.Left := ScaleX(28);
    Intro.Top := ScaleY(58);
    Intro.Width := ScaleX(464);
    Intro.Height := ScaleY(22);
    Intro.Caption := CustomMessage('QirtasChooseIntro');
    Intro.Font.Color := clGrayText;

    gAppOnlyRadio := TNewRadioButton.Create(Form);
    gAppOnlyRadio.Parent := Form;
    gAppOnlyRadio.Left := ScaleX(36);
    gAppOnlyRadio.Top := ScaleY(94);
    gAppOnlyRadio.Width := ScaleX(448);
    gAppOnlyRadio.Height := ScaleY(22);
    gAppOnlyRadio.Caption := CustomMessage('QirtasAppOnly');
    gAppOnlyRadio.Checked := True;

    gAppOnlyNote := TNewStaticText.Create(Form);
    gAppOnlyNote.Parent := Form;
    gAppOnlyNote.Left := ScaleX(60);
    gAppOnlyNote.Top := ScaleY(120);
    gAppOnlyNote.Width := ScaleX(420);
    gAppOnlyNote.Height := ScaleY(22);
    gAppOnlyNote.Caption := CustomMessage('QirtasAppOnlyNote');

    gDeleteDataRadio := TNewRadioButton.Create(Form);
    gDeleteDataRadio.Parent := Form;
    gDeleteDataRadio.Left := ScaleX(36);
    gDeleteDataRadio.Top := ScaleY(158);
    gDeleteDataRadio.Width := ScaleX(448);
    gDeleteDataRadio.Height := ScaleY(22);
    gDeleteDataRadio.Caption := CustomMessage('QirtasDeleteData');

    gDeleteDataNote := TNewStaticText.Create(Form);
    gDeleteDataNote.Parent := Form;
    gDeleteDataNote.Left := ScaleX(60);
    gDeleteDataNote.Top := ScaleY(184);
    gDeleteDataNote.Width := ScaleX(420);
    gDeleteDataNote.Height := ScaleY(40);
    gDeleteDataNote.AutoSize := False;
    gDeleteDataNote.WordWrap := True;
    gDeleteDataNote.Caption := CustomMessage('QirtasDeleteDataNote');

    SafetyNote := TNewStaticText.Create(Form);
    SafetyNote.Parent := Form;
    SafetyNote.Left := ScaleX(28);
    SafetyNote.Top := ScaleY(238);
    SafetyNote.Width := ScaleX(464);
    SafetyNote.Height := ScaleY(22);
    SafetyNote.Caption := CustomMessage('QirtasNeverDeleted');
    SafetyNote.Font.Style := [fsBold];

    gActionButton := TNewButton.Create(Form);
    gActionButton.Parent := Form;
    gActionButton.Left := ScaleX(238);
    gActionButton.Top := ScaleY(282);
    gActionButton.Width := ScaleX(180);
    gActionButton.Height := ScaleY(28);
    gActionButton.ModalResult := mrOk;
    gActionButton.Default := True;

    CancelButton := TNewButton.Create(Form);
    CancelButton.Parent := Form;
    CancelButton.Left := ScaleX(426);
    CancelButton.Top := ScaleY(282);
    CancelButton.Width := ScaleX(66);
    CancelButton.Height := ScaleY(28);
    CancelButton.Caption := CustomMessage('QirtasCancel');
    CancelButton.ModalResult := mrCancel;
    CancelButton.Cancel := True;

    gAppOnlyRadio.OnClick := @UninstallChoiceChanged;
    gDeleteDataRadio.OnClick := @UninstallChoiceChanged;
    UpdateUninstallChoice;
    Form.ActiveControl := gAppOnlyRadio;
    Result := Form.ShowModal() = mrOk;
  finally
    Form.Free();
    gAppOnlyRadio := nil;
    gDeleteDataRadio := nil;
    gAppOnlyNote := nil;
    gDeleteDataNote := nil;
    gActionButton := nil;
  end;
end;

function InitializeUninstall: Boolean;
begin
  Result := True;
  if UninstallSilent then
    gKeepUserData := not HasCommandLineParam('/DELETEUSERDATA')
  else if HasCommandLineParam('/DELETEUSERDATA') then
    gKeepUserData := False
  else
    Result := ShowUninstallChoiceForm;
end;

procedure ShowCleanupIncompleteForm(const Failures: string);
var
  Form: TSetupForm;
  Heading, Explanation, SafetyNote: TNewStaticText;
  Paths: TNewMemo;
  CloseButton: TNewButton;
begin
  Form := CreateCustomForm();
  try
    Form.Caption := CustomMessage('QirtasResultFormCaption');
    Form.ClientWidth := ScaleX(520);
    Form.ClientHeight := ScaleY(310);
    Form.Position := poScreenCenter;

    Heading := TNewStaticText.Create(Form);
    Heading.Parent := Form;
    Heading.Left := ScaleX(28);
    Heading.Top := ScaleY(24);
    Heading.Width := ScaleX(464);
    Heading.Height := ScaleY(28);
    Heading.Caption := CustomMessage('QirtasResultHeading');
    Heading.Font.Size := 13;
    Heading.Font.Style := [fsBold];
    Heading.Font.Color := clRed;

    Explanation := TNewStaticText.Create(Form);
    Explanation.Parent := Form;
    Explanation.Left := ScaleX(28);
    Explanation.Top := ScaleY(62);
    Explanation.Width := ScaleX(464);
    Explanation.Height := ScaleY(38);
    Explanation.AutoSize := False;
    Explanation.WordWrap := True;
    Explanation.Caption := CustomMessage('QirtasResultExplanation');

    Paths := TNewMemo.Create(Form);
    Paths.Parent := Form;
    Paths.Left := ScaleX(28);
    Paths.Top := ScaleY(108);
    Paths.Width := ScaleX(464);
    Paths.Height := ScaleY(92);
    Paths.Text := Failures;
    Paths.ReadOnly := True;
    Paths.ScrollBars := ssVertical;

    SafetyNote := TNewStaticText.Create(Form);
    SafetyNote.Parent := Form;
    SafetyNote.Left := ScaleX(28);
    SafetyNote.Top := ScaleY(214);
    SafetyNote.Width := ScaleX(464);
    SafetyNote.Height := ScaleY(22);
    SafetyNote.Caption := CustomMessage('QirtasNotTouched');
    SafetyNote.Font.Style := [fsBold];

    CloseButton := TNewButton.Create(Form);
    CloseButton.Parent := Form;
    CloseButton.Left := ScaleX(402);
    CloseButton.Top := ScaleY(258);
    CloseButton.Width := ScaleX(90);
    CloseButton.Height := ScaleY(28);
    CloseButton.Caption := CustomMessage('QirtasClose');
    CloseButton.ModalResult := mrOk;
    CloseButton.Default := True;
    Form.ActiveControl := CloseButton;
    Form.ShowModal();
  finally
    Form.Free();
  end;
end;

{ --- Uninstall: perform the complete cleanup after files are removed. ------- }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    gCleanupFailures := DeleteUserData(gKeepUserData);
    CleanupArtifacts;
    if gCleanupFailures <> '' then
    begin
      Log('Unable to remove all requested app-data paths:' + #13#10 + gCleanupFailures);
      if not UninstallSilent then
        ShowCleanupIncompleteForm(gCleanupFailures);
    end;
  end;
end;

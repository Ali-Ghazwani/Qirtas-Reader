; Custom NSIS hooks for Qirtas Reader.
;
; electron-builder owns same-product upgrades (it runs the installed version's uninstaller). Around its
; wizard this include adds the screens a mainstream Windows app has:
;   - a branded welcome page (the sidebar picture) before anything else;
;   - a maintenance page when a copy is already installed: upgrade, repair or uninstall,
;     or replace a copy that only the Inno installer put there. Uninstall and replace run
;     the real uninstaller, never the Windows Settings page;
;   - an "Additional tasks" page: add to PATH, checked by default as in VS Code and Git;
;   - App Paths, so Win+R and Start find "qirtas" without touching PATH;
;   - the .md "Open with" entries (never the default: Windows keeps that choice);
;   - on uninstall: a branded welcome, a keep-or-remove-data choice and a result page.
;
; Command boundary. An elevated setup must never turn registry text into a command. The
; setup runs a program from a registration in ONE case, and only like this: the registration
; is under HKLM (writing it needs administrator rights), it names a FOLDER on a local drive,
; and the file run is a fixed name inside that folder ("Uninstall <product>.exe", or
; unins000.exe for the Inno copy). It never reads or runs the uninstall command a registration
; stores, and it never runs anything from HKCU (a user can write there).

!include "FileFunc.nsh"
!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "WinMessages.nsh"
; NOTE: electron-builder's bundled NSIS ships a STRIPPED FileFunc.nsh without
; ${VersionCompare} — the dotted-version comparison below is self-contained.

; The app-owned ProgID for .md and .markdown, the same one the Inno setup registers.
; The installer writes it and the uninstaller removes it.
!define QIRTAS_PROGID "Qirtas.Reader.Markdown"

; App Paths: Win+R, Start and ShellExecute find "qirtas" through this key, so the app
; starts by name without any change to PATH.
!define QIRTAS_APPPATHS_KEY "Software\Microsoft\Windows\CurrentVersion\App Paths\qirtas.exe"

!ifndef VERSION
  !define VERSION "0.0.0"
!endif

!ifndef BUILD_UNINSTALLER

; ── Numeric dotted-version compare (self-contained; the bundled FileFunc has no
;    ${VersionCompare}). Result: OUT = 0 equal · 1 = A newer · 2 = B newer.
;    Supports 1-4 numeric components ("1.2.0"); missing components count as 0.
!macro QirtasVersionCompare A B OUT
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  StrCpy $0 "${A}"
  StrCpy $1 "${B}"
  StrCpy ${OUT} "0"
  StrCpy $2 "1"                ; component index
qirtas_vc_loop:
  ; --- next numeric component of A into $3, advance $0 past the '.' ---
  StrCpy $3 "0"
  StrCpy $4 0
qirtas_vc_a1:
  StrCpy $5 "$0" 1 $4
  ${If} $5 == ""
    StrCpy $0 ""
    Goto qirtas_vc_a2
  ${EndIf}
  ${If} $5 == "."
    IntOp $4 $4 + 1
    StrCpy $0 "$0" "" $4
    Goto qirtas_vc_a2
  ${EndIf}
  IntOp $3 $3 * 10
  IntOp $3 $3 + $5
  IntOp $4 $4 + 1
  Goto qirtas_vc_a1
qirtas_vc_a2:
  ; --- next numeric component of B into $6, advance $1 past the '.' ---
  ; ($6 is the VALUE, $4 is the scan index — never mix them, or every compare
  ;  reports "upgrade".)
  StrCpy $6 "0"
  StrCpy $4 0
qirtas_vc_b1:
  StrCpy $5 "$1" 1 $4
  ${If} $5 == ""
    StrCpy $1 ""
    Goto qirtas_vc_cmp
  ${EndIf}
  ${If} $5 == "."
    IntOp $4 $4 + 1
    StrCpy $1 "$1" "" $4
    Goto qirtas_vc_cmp
  ${EndIf}
  IntOp $6 $6 * 10
  IntOp $6 $6 + $5
  IntOp $4 $4 + 1
  Goto qirtas_vc_b1
qirtas_vc_cmp:
  ; $3 = installed component, $6 = setup component
  ${If} $3 > $6
    StrCpy ${OUT} "1"
    Goto qirtas_vc_done
  ${EndIf}
  ${If} $3 < $6
    StrCpy ${OUT} "2"
    Goto qirtas_vc_done
  ${EndIf}
  IntOp $2 $2 + 1
  ${If} $2 > 4
    Goto qirtas_vc_done
  ${EndIf}
  Goto qirtas_vc_loop
qirtas_vc_done:
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

; The electron-builder uninstall key is the APP_GUID derived from the appId —
; the same UUID documented (and required to stay in sync) in setup.iss as
; EB_NSIS_KEY; the Inno key is its UNINSTALL_KEY. The DisplayVersion VALUE says which
; version is there and the InstallLocation VALUE names its folder; no stored uninstall command
; is ever read.
!define QIRTAS_EB_UNINSTALL_KEY  "9a8cd1d9-6918-5384-abd6-aea46f3c8ba7"
!define QIRTAS_INNO_UNINSTALL_KEY "{5A4EA789-8742-4354-9CFD-204F4228FE8C}_is1"

Var QirtasDetectedVersion ; This installer's own copy (all users)
Var QirtasDetectedDir
Var QirtasOtherVersion    ; A copy only the Inno installer installed
Var QirtasOtherDir
Var QirtasOtherSource     ; "inno" (all users) or "inno-user" (one account only)
; .onInit and the wizard pages run before the install log exists, so a DetailPrint there
; is never shown. Their notes are kept here and printed by customInstall.
Var QirtasLog
!macro QirtasNote MSG
  StrCpy $QirtasLog "$QirtasLog${MSG}  "
!macroend

; The "Add to PATH" task. $QirtasAddToPath starts at 1 (checked by default, as in VS Code
; and Git for Windows); the tasks page sets it from its checkbox, and a silent install
; passes /no-path to leave PATH alone.
Var QirtasAddToPath
Var QirtasTasksPage
Var QirtasPathCheck

; The maintenance page — an existing installation is presented as a wizard page with
; radio choices and sub-captions, never as a wall of text in a modal MessageBox.
Var QirtasMaintMode          ; "" none · "upgrade" · "same" · "downgrade" · "other" · "otheruser"
Var QirtasMaintPage
Var QirtasMaintVersionLine
Var QirtasMaintRadioA
Var QirtasMaintRadioB
Var QirtasMaintNoteB
Var QirtasMaintStatus

; Localized prompt bodies are selected at RUNTIME by $LANGUAGE (1025 ar / else en)
; inside the page functions — LangString-per-language would warn 6040 for every language
; table electron-builder ships that we do not translate.

; The folder a registration names must be a local drive path below the drive root, so a
; network share or a bare "C:\" can never become the place a program is run from.
; Clobbers $R7-$R9.
!macro QirtasLocalFolder DIR OUT
  StrCpy ${OUT} "0"
  StrLen $R7 "${DIR}"
  StrCpy $R8 "${DIR}" 1 1
  StrCpy $R9 "${DIR}" 1 2
  ${If} $R7 > 3
  ${AndIf} $R8 == ":"
  ${AndIf} $R9 == "\"
    StrCpy ${OUT} "1"
  ${EndIf}
!macroend

; A registration is an installation only if its program file is there. An uninstall that
; stopped part-way (or a copy deleted by hand) leaves the uninstall key and its
; DisplayVersion behind; the setup must not offer "Repair" for an app that is not installed.
; Each probe reads the InstallLocation VALUE of its own hive (read-only, never executed);
; a registration without its program counts as no installation, and the next probe runs.
;
; One live install. $QirtasDetected* is this installer's own copy (per machine: that is the
; only way this setup installs), which it upgrades, repairs or uninstalls. $QirtasOther* is
; a copy only the Inno installer put there: installing over it left Inno's registration
; orphaned, so the setup replaces it instead.
!macro QirtasDetectInstalledVersion
  StrCpy $QirtasDetectedVersion ""
  StrCpy $QirtasDetectedDir ""
  StrCpy $QirtasOtherVersion ""
  StrCpy $QirtasOtherDir ""
  StrCpy $QirtasOtherSource ""
  StrCpy $QirtasLog "" ; Going Back and then Next runs this again; its notes are not repeated

  ReadRegStr $0 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${QIRTAS_EB_UNINSTALL_KEY}" "DisplayVersion"
  ${If} $0 != ""
    StrCpy $1 ""
    ReadRegStr $1 HKLM "Software\${QIRTAS_EB_UNINSTALL_KEY}" "InstallLocation"
    ${IfNot} ${FileExists} "$1\${PRODUCT_FILENAME}.exe"
      !insertmacro QirtasNote "Ignoring a leftover registration of Qirtas Reader $0 (nsis): no program at '$1'."
    ${Else}
      StrCpy $QirtasDetectedVersion $0
      StrCpy $QirtasDetectedDir $1
    ${EndIf}
  ${EndIf}

  ; Inno installs matter only when this installer has no copy of its own.
  ${If} $QirtasDetectedVersion == ""
    ReadRegStr $0 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${QIRTAS_INNO_UNINSTALL_KEY}" "DisplayVersion"
    ${If} $0 != ""
      StrCpy $1 ""
      ReadRegStr $1 HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${QIRTAS_INNO_UNINSTALL_KEY}" "InstallLocation"
      ${IfNot} ${FileExists} "$1\${PRODUCT_FILENAME}.exe"
        !insertmacro QirtasNote "Ignoring a leftover registration of Qirtas Reader $0 (inno): no program at '$1'."
      ${Else}
        StrCpy $QirtasOtherVersion $0
        StrCpy $QirtasOtherDir $1
        StrCpy $QirtasOtherSource "inno"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $QirtasDetectedVersion == ""
  ${AndIf} $QirtasOtherVersion == ""
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${QIRTAS_INNO_UNINSTALL_KEY}" "DisplayVersion"
    ${If} $0 != ""
      StrCpy $1 ""
      ReadRegStr $1 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${QIRTAS_INNO_UNINSTALL_KEY}" "InstallLocation"
      ${IfNot} ${FileExists} "$1\${PRODUCT_FILENAME}.exe"
        !insertmacro QirtasNote "Ignoring a leftover registration of Qirtas Reader $0 (inno-user): no program at '$1'."
      ${Else}
        StrCpy $QirtasOtherVersion $0
        StrCpy $QirtasOtherSource "inno-user"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

!macro customInit
  ; PATH is a task that is on by default. A silent install passes /no-path to skip it.
  ; The maintenance page owns every
  ; existing-installation decision.
  StrCpy $QirtasAddToPath "1"
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/no-path" $R1
  ${IfNot} ${Errors}
    StrCpy $QirtasAddToPath "0"
  ${EndIf}
  ; A silent setup never shows the maintenance page, so a copy only the Inno installer put
  ; there is refused here: installing over it left Inno's registration orphaned.
  ${If} ${Silent}
    !insertmacro QirtasDetectInstalledVersion
    ${If} $QirtasDetectedVersion == ""
    ${AndIf} $QirtasOtherVersion != ""
      SetErrorLevel 2
      Quit
    ${EndIf}
    ; Never downgrade silently (as the Inno setup): a newer copy stays.
    ${If} $QirtasDetectedVersion != ""
      !insertmacro QirtasVersionCompare "$QirtasDetectedVersion" "${VERSION}" $R9
      ${If} $R9 == 1
        SetErrorLevel 2
        Quit
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; ── Welcome page and maintenance page ───────────────────────────────────
; First page of the wizard (electron-builder's customWelcomePage slot). A fresh install
; sees the branded welcome page. When a copy is already installed the welcome page skips
; itself and the maintenance page takes its place: it shows the version state and radio
; choices. Uninstall and replace run the real uninstaller (see the file header).
!macro customWelcomePage
  !define MUI_PAGE_CUSTOMFUNCTION_PRE QirtasWelcomePre
  !insertmacro MUI_PAGE_WELCOME
  Page custom QirtasMaintenancePageCreate QirtasMaintenancePageLeave
!macroend

Function QirtasWelcomePre
  !insertmacro QirtasDetectInstalledVersion
  ${If} $QirtasDetectedVersion != ""
  ${OrIf} $QirtasOtherVersion != ""
    Abort ; the maintenance page is the first page
  ${EndIf}
FunctionEnd

Function QirtasMaintenancePageCreate
  ${If} ${Silent}
    Abort
  ${EndIf}
  !insertmacro QirtasDetectInstalledVersion
  ${If} $QirtasDetectedVersion == ""
  ${AndIf} $QirtasOtherVersion == ""
    Abort ; fresh install — the wizard continues at the license page
  ${EndIf}

  ${If} $QirtasDetectedVersion == ""
    StrCpy $QirtasMaintMode "other" ; Installed by the Inno installer only
    ${If} $QirtasOtherSource == "inno-user"
      StrCpy $QirtasMaintMode "otheruser"
    ${EndIf}
    !insertmacro QirtasNote "Existing install by the other installer: Qirtas Reader $QirtasOtherVersion ($QirtasOtherSource)."
  ${Else}
    ; $R9: 0 equal · 1 installed newer (downgrade) · 2 installed older (upgrade)
    !insertmacro QirtasVersionCompare "$QirtasDetectedVersion" "${VERSION}" $R9
    ${If} $R9 == 2
      StrCpy $QirtasMaintMode "upgrade"
    ${ElseIf} $R9 == 0
      StrCpy $QirtasMaintMode "same"
    ${Else}
      StrCpy $QirtasMaintMode "downgrade"
    ${EndIf}
    !insertmacro QirtasNote "Existing install: Qirtas Reader $QirtasDetectedVersion (nsis); mode: $QirtasMaintMode."
  ${EndIf}

  ${If} $LANGUAGE == 1025
    nsDialogs::SetRTL 1
    !insertmacro MUI_HEADER_TEXT "قارئ القرطاس مثبّت بالفعل" "اختر ما تريد فعله"
    StrCpy $QirtasMaintVersionLine "على هذا الجهاز: $QirtasDetectedVersion · هذا المثبِّت: ${VERSION}"
    ${If} $QirtasMaintMode == "other"
      !insertmacro MUI_HEADER_TEXT "قارئ القرطاس مثبّت عبر مثبِّت ‎Inno‏" "سيستبدله هذا المثبِّت"
      StrCpy $QirtasMaintVersionLine "على هذا الجهاز: $QirtasOtherVersion (مثبِّت ‎Inno‏) · هذا المثبِّت: ${VERSION}"
      StrCpy $R3 "استبدالها بالإصدار ${VERSION} (موصى به)"
      StrCpy $R4 "يُزيل المثبِّت النسخة الحالية أولًا، وتبقى ملاحظاتك وإعداداتك كما هي."
      StrCpy $R5 "الخروج من المثبِّت"
      StrCpy $R6 "لا يُجرى أي تغيير."
    ${ElseIf} $QirtasMaintMode == "otheruser"
      !insertmacro MUI_HEADER_TEXT "قارئ القرطاس مثبّت لحسابك عبر مثبِّت ‎Inno‏" "أزل تلك النسخة أولًا"
      StrCpy $QirtasMaintVersionLine "على هذا الجهاز: $QirtasOtherVersion (مثبِّت ‎Inno‏، لحسابك فقط) · هذا المثبِّت: ${VERSION}"
      StrCpy $R3 "الخروج من المثبِّت"
      StrCpy $R4 "أزل النسخة المثبتة لحسابك من «التطبيقات المثبتة» في إعدادات ويندوز، ثم شغّل هذا المثبِّت مرة أخرى."
      StrCpy $R5 ""
      StrCpy $R6 ""
    ${ElseIf} $QirtasMaintMode == "downgrade"
      StrCpy $R3 "الخروج من المثبِّت (موصى به)"
      StrCpy $R4 "النسخة المثبتة أحدث — لا يُجرى أي تغيير."
      StrCpy $R5 "فرض الرجوع إلى الإصدار ${VERSION}"
      StrCpy $R6 "غير مستحسن — قد يُفسد الإعدادات الأحدث."
    ${ElseIf} $QirtasMaintMode == "same"
      StrCpy $R3 "إصلاح — إعادة تثبيت ${VERSION}"
      StrCpy $R4 "إعادة تثبيت الإصدار نفسه فوق النسخة الحالية (موصى به)."
      StrCpy $R5 "إزالة قارئ القرطاس"
      StrCpy $R6 "يشغّل مُزيل التثبيت، ثم يُغلق هذا المثبِّت."
    ${Else}
      StrCpy $R3 "الترقية إلى ${VERSION}"
      StrCpy $R4 "موصى به — ملاحظاتك وإعداداتك محفوظة."
      StrCpy $R5 "إزالة قارئ القرطاس"
      StrCpy $R6 "يشغّل مُزيل التثبيت، ثم يُغلق هذا المثبِّت."
    ${EndIf}
  ${Else}
    !insertmacro MUI_HEADER_TEXT "Qirtas Reader is already installed" "Choose what to do"
    StrCpy $QirtasMaintVersionLine "On this computer: $QirtasDetectedVersion · this installer: ${VERSION}"
    ${If} $QirtasMaintMode == "other"
      !insertmacro MUI_HEADER_TEXT "Qirtas Reader was installed by the Inno setup" "This setup will replace it"
      StrCpy $QirtasMaintVersionLine "On this computer: $QirtasOtherVersion (Inno setup) · this installer: ${VERSION}"
      StrCpy $R3 "Replace it with ${VERSION} (recommended)"
      StrCpy $R4 "Setup removes the current copy first. Your notes and settings are kept."
      StrCpy $R5 "Exit Setup"
      StrCpy $R6 "Nothing will be changed."
    ${ElseIf} $QirtasMaintMode == "otheruser"
      !insertmacro MUI_HEADER_TEXT "Qirtas Reader was installed by the Inno setup for your account" "Remove that copy first"
      StrCpy $QirtasMaintVersionLine "On this computer: $QirtasOtherVersion (Inno setup, your account only) · this installer: ${VERSION}"
      StrCpy $R3 "Exit Setup"
      StrCpy $R4 "Remove the copy installed for your account from Installed apps in Windows Settings, then run this Setup again."
      StrCpy $R5 ""
      StrCpy $R6 ""
    ${ElseIf} $QirtasMaintMode == "downgrade"
      StrCpy $R3 "Exit Setup (recommended)"
      StrCpy $R4 "The installed copy is newer — nothing will be changed."
      StrCpy $R5 "Force the downgrade to ${VERSION}"
      StrCpy $R6 "Not recommended — may corrupt newer settings."
    ${ElseIf} $QirtasMaintMode == "same"
      StrCpy $R3 "Repair — reinstall ${VERSION}"
      StrCpy $R4 "Reinstall this version over the existing copy (recommended)."
      StrCpy $R5 "Uninstall Qirtas Reader"
      StrCpy $R6 "Runs the uninstaller, then closes Setup."
    ${Else}
      StrCpy $R3 "Upgrade to ${VERSION}"
      StrCpy $R4 "Recommended — your notes and settings are preserved."
      StrCpy $R5 "Uninstall Qirtas Reader"
      StrCpy $R6 "Runs the uninstaller, then closes Setup."
    ${EndIf}
  ${EndIf}

  nsDialogs::Create 1018
  Pop $QirtasMaintPage
  ${If} $QirtasMaintPage == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0u 2u 300u 12u $QirtasMaintVersionLine
  Pop $QirtasMaintVersionLine
  ${If} $QirtasMaintMode == "downgrade"
  ${OrIf} $QirtasMaintMode == "otheruser"
    SetCtlColors $QirtasMaintVersionLine "B42318" "transparent"
  ${Else}
    SetCtlColors $QirtasMaintVersionLine "005FB8" "transparent"
  ${EndIf}

  ${NSD_CreateRadioButton} 2u 22u 296u 12u $R3
  Pop $QirtasMaintRadioA
  ${NSD_CreateLabel} 18u 36u 280u 22u $R4
  Pop $R0
  SetCtlColors $R0 "444444" "transparent"

  ${NSD_CreateRadioButton} 2u 66u 296u 12u $R5
  Pop $QirtasMaintRadioB
  ${NSD_CreateLabel} 18u 80u 280u 22u $R6
  Pop $QirtasMaintNoteB
  ${If} $QirtasMaintMode == "downgrade"
    SetCtlColors $QirtasMaintNoteB "B42318" "transparent"
  ${Else}
    SetCtlColors $QirtasMaintNoteB "444444" "transparent"
  ${EndIf}
  ; One choice only: the second radio is not shown.
  ${If} $QirtasMaintMode == "otheruser"
    ShowWindow $QirtasMaintRadioB ${SW_HIDE}
    ShowWindow $QirtasMaintNoteB ${SW_HIDE}
  ${EndIf}

  ; A failed removal says so here (the page stays open); no modal dialog.
  ${NSD_CreateLabel} 0u 112u 300u 24u ""
  Pop $QirtasMaintStatus
  SetCtlColors $QirtasMaintStatus "B42318" "transparent"

  ${NSD_Check} $QirtasMaintRadioA
  nsDialogs::Show
FunctionEnd

Function QirtasShowRemoveFailed
  ${If} $LANGUAGE == 1025
    ${NSD_SetText} $QirtasMaintStatus "تعذّرت إزالة النسخة الحالية. أغلق قارئ القرطاس ثم حاول مرة أخرى."
  ${Else}
    ${NSD_SetText} $QirtasMaintStatus "The current copy could not be removed. Close Qirtas Reader and try again."
  ${EndIf}
FunctionEnd

; Runs the uninstaller of this installer's own copy and waits for it. The file is a fixed
; name inside the HKLM-registered folder (see the file header). The uninstaller shows its
; own wizard (its "keep my data?" page included). $R0 on return: "0" removed, "1" not.
Function QirtasUninstallOwnCopy
  StrCpy $R0 "1"
  !insertmacro QirtasLocalFolder "$QirtasDetectedDir" $R1
  ${If} $R1 != "1"
    Return
  ${EndIf}
  ${IfNot} ${FileExists} "$QirtasDetectedDir\Uninstall ${PRODUCT_FILENAME}.exe"
    Return
  ${EndIf}
  ; Run a copy from the plugins folder: the original sits in the folder being removed, and
  ; with _?= the uninstaller runs in place, so the copy can delete the original.
  CopyFiles /SILENT "$QirtasDetectedDir\Uninstall ${PRODUCT_FILENAME}.exe" "$PLUGINSDIR\qirtas-uninstall.exe"
  HideWindow
  ExecWait '"$PLUGINSDIR\qirtas-uninstall.exe" /allusers _?=$QirtasDetectedDir'
  BringToFront
  ${IfNot} ${FileExists} "$QirtasDetectedDir\${PRODUCT_FILENAME}.exe"
    StrCpy $R0 "0"
  ${EndIf}
FunctionEnd

; Removes the copy only the Inno installer installed (all users), keeping its data. Inno's
; uninstaller hands over to a temporary copy of itself and returns at once, so this waits
; (up to two minutes) until the program file is gone. The window is hidden meanwhile, so
; it never shows as "not responding". $R0 on return: "0" removed, "1" not.
Function QirtasReplaceOtherCopy
  StrCpy $R0 "1"
  ${If} $QirtasOtherSource != "inno"
    Return
  ${EndIf}
  !insertmacro QirtasLocalFolder "$QirtasOtherDir" $R1
  ${If} $R1 != "1"
    Return
  ${EndIf}
  ${IfNot} ${FileExists} "$QirtasOtherDir\unins000.exe"
    Return
  ${EndIf}
  HideWindow
  ExecWait '"$QirtasOtherDir\unins000.exe" /VERYSILENT /NORESTART /SUPPRESSMSGBOXES'
  StrCpy $R5 0
  qirtas_other_wait:
    ${IfNot} ${FileExists} "$QirtasOtherDir\${PRODUCT_FILENAME}.exe"
      StrCpy $R0 "0"
      Goto qirtas_other_done
    ${EndIf}
    IntOp $R5 $R5 + 1
    ${If} $R5 > 240
      Goto qirtas_other_done
    ${EndIf}
    Sleep 500
    Goto qirtas_other_wait
  qirtas_other_done:
  BringToFront
FunctionEnd

Function QirtasMaintenancePageLeave
  ${NSD_GetState} $QirtasMaintRadioA $R0
  ${If} $QirtasMaintMode == "otheruser"
    Quit
  ${EndIf}
  ; A copy only the Inno installer installed is replaced: remove it, then the wizard goes on.
  ${If} $QirtasMaintMode == "other"
    ${If} $R0 != ${BST_CHECKED}
      Quit
    ${EndIf}
    ${NSD_SetText} $QirtasMaintStatus ""
    Call QirtasReplaceOtherCopy
    ${If} $R0 != "0"
      Call QirtasShowRemoveFailed
      Abort
    ${EndIf}
    !insertmacro QirtasNote "Replaced the copy the Inno setup installed."
    Return
  ${EndIf}
  ${If} $QirtasMaintMode == "downgrade"
    ${If} $R0 == ${BST_CHECKED}
      Quit
    ${EndIf}
    !insertmacro QirtasNote "Forced downgrade requested by the user."
    Return
  ${EndIf}
  ${If} $R0 == ${BST_CHECKED}
    ${If} $QirtasMaintMode == "upgrade"
      !insertmacro QirtasNote "Upgrading $QirtasDetectedVersion -> ${VERSION}."
    ${Else}
      !insertmacro QirtasNote "Repairing over the existing installation."
    ${EndIf}
    Return
  ${EndIf}
  ; The uninstall choice: run the uninstaller (its own wizard), then Setup is done. If the
  ; person cancels inside the uninstaller the copy is still there and this page stays open.
  ${NSD_SetText} $QirtasMaintStatus ""
  Call QirtasUninstallOwnCopy
  ${If} $R0 == "0"
    Quit
  ${EndIf}
  ${IfNot} ${FileExists} "$QirtasDetectedDir\${PRODUCT_FILENAME}.exe"
    Quit
  ${EndIf}
  Call QirtasShowRemoveFailed
  Abort
FunctionEnd

; ── Additional tasks page ───────────────────────────────────────────────
; Electron-builder's slot between the directory page and the install section
; (assistedInstaller.nsh "customPageAfterChangeDir"). One task for now: add to PATH,
; checked by default, as VS Code and Git for Windows do. The uninstaller removes exactly
; that entry again.
!macro customPageAfterChangeDir
  Page custom QirtasTasksPageCreate QirtasTasksPageLeave
!macroend

Function QirtasTasksPageCreate
  ${If} ${Silent}
    Abort
  ${EndIf}

  ${If} $LANGUAGE == 1025
    nsDialogs::SetRTL 1
    !insertmacro MUI_HEADER_TEXT "مهام إضافية" "اختر ما سينفّذه المثبِّت أيضًا"
    StrCpy $R1 "إضافة قارئ القرطاس إلى PATH"
    StrCpy $R2 "يتيح لك تشغيل البرنامج بكتابة الأمر qirtas في موجّه الأوامر أو PowerShell، مثل: qirtas notes.md. لا ضرر منه إن كنت لا تستخدم الطرفية. يُزال تلقائيًا عند إلغاء التثبيت."
  ${Else}
    !insertmacro MUI_HEADER_TEXT "Additional tasks" "Choose what else Setup should do"
    StrCpy $R1 "Add Qirtas Reader to PATH"
    StrCpy $R2 "Lets you start the app by typing the command qirtas in Command Prompt or PowerShell, for example: qirtas notes.md. Harmless if you never use a terminal. Removed automatically when you uninstall."
  ${EndIf}

  nsDialogs::Create 1018
  Pop $QirtasTasksPage
  ${If} $QirtasTasksPage == error
    Abort
  ${EndIf}

  ${NSD_CreateCheckbox} 2u 8u 296u 12u $R1
  Pop $QirtasPathCheck
  ${NSD_CreateLabel} 18u 22u 280u 28u $R2
  Pop $R0
  SetCtlColors $R0 "444444" "transparent"

  ; Going Back and then Next shows the choice that was made; the first time, the default.
  ${If} $QirtasAddToPath == "1"
    ${NSD_Check} $QirtasPathCheck
  ${EndIf}
  nsDialogs::Show
FunctionEnd

Function QirtasTasksPageLeave
  ${NSD_GetState} $QirtasPathCheck $R0
  ${If} $R0 == ${BST_CHECKED}
    StrCpy $QirtasAddToPath "1"
  ${Else}
    StrCpy $QirtasAddToPath "0"
  ${EndIf}
FunctionEnd

; Runs inside the install section (assisted and silent alike). EnVar::AddValueEx
; appends only when the folder is not already on PATH, respects the value's
; expandable (REG_EXPAND_SZ) form, and the plugin broadcasts WM_SETTINGCHANGE
; itself after a successful write.
!macro customInstall
  ${If} $QirtasLog != ""
    DetailPrint "$QirtasLog"
  ${EndIf}
  ; .md and .markdown get an "Open with" entry under the app's own ProgID, as in the
  ; Inno setup. Explorer lists New > Markdown Document only when .md names a ProgID with
  ; a ShellNew key, so .md's default is set to the app's ProgID while no other program
  ; holds it. The default app the user picks in Windows (UserChoice) is not touched.
  WriteRegStr SHCTX "Software\Classes\${QIRTAS_PROGID}" "" "Markdown Document"
  WriteRegStr SHCTX "Software\Classes\${QIRTAS_PROGID}\DefaultIcon" "" "$INSTDIR\resources\markdown-file-icon.ico,0"
  WriteRegStr SHCTX "Software\Classes\${QIRTAS_PROGID}\shell" "" "open"
  WriteRegStr SHCTX "Software\Classes\${QIRTAS_PROGID}\shell\open" "" "Open with ${PRODUCT_NAME}"
  WriteRegStr SHCTX "Software\Classes\${QIRTAS_PROGID}\shell\open\command" "" '"$INSTDIR\${PRODUCT_FILENAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "${QIRTAS_PROGID}" ""
  WriteRegStr SHCTX "Software\Classes\.markdown\OpenWithProgids" "${QIRTAS_PROGID}" ""
  ReadRegStr $R0 HKCR ".md" ""
  ${If} $R0 == ""
  ${OrIf} $R0 == "${QIRTAS_PROGID}"
    WriteRegStr SHCTX "Software\Classes\.md" "" "${QIRTAS_PROGID}"
  ${EndIf}
  WriteRegStr SHCTX "Software\Classes\.md\${QIRTAS_PROGID}\ShellNew" "NullFile" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ; App Paths: Win+R, Start and ShellExecute find "qirtas" by name; PATH is not needed.
  WriteRegStr SHCTX "${QIRTAS_APPPATHS_KEY}" "" "$INSTDIR\${PRODUCT_FILENAME}.exe"
  WriteRegStr SHCTX "${QIRTAS_APPPATHS_KEY}" "Path" "$INSTDIR"

  ; The folder itself holds DLLs (ffmpeg.dll, vulkan-1.dll and more) that programs
  ; searching PATH would find, and its program name has a space. PATH gets a bin folder
  ; with one command, qirtas, that starts the app and returns.
  CreateDirectory "$INSTDIR\bin"
  FileOpen $R1 "$INSTDIR\bin\qirtas.cmd" w
  FileWrite $R1 "@echo off$\r$\n"
  FileWrite $R1 'start "" "%~dp0..\${PRODUCT_FILENAME}.exe" %*$\r$\n'
  FileClose $R1

  ${If} $QirtasAddToPath == "1"
    EnVar::SetHKLM
    EnVar::AddValueEx "PATH" "$INSTDIR\bin"
    Pop $R0
    ${If} $R0 == "0"
      DetailPrint "Added $INSTDIR\bin to the system PATH."
    ${Else}
      DetailPrint "The system PATH was left unchanged (the update failed)."
    ${EndIf}
  ${EndIf}
!macroend

!endif  ; !ifndef BUILD_UNINSTALLER

; >>> QirtasDeleteTree (tests/installer/safe-delete.test.ps1 compiles this block)
; Deletes a folder tree without following a junction or a symbolic link. RMDir /r follows
; them, so an elevated uninstaller could delete the files a link planted in the user's
; app data points at. Here a reparse point loses only the link itself (RMDir without /r
; removes a junction, never its target; Delete removes a file link), and only real
; folders are entered. Usage: Push "<folder>" then Call [un.]QirtasDeleteTree.
!macro QirtasDeleteTreeFunction PREFIX
Function ${PREFIX}QirtasDeleteTree
  Exch $0 ; the folder
  Push $1 ; find handle
  Push $2 ; entry name
  Push $3 ; attributes
  System::Call 'kernel32::GetFileAttributesW(w "$0") i .r3'
  ${If} $3 = -1
    Goto qirtas_dt_done
  ${EndIf}
  IntOp $3 $3 & 0x400 ; FILE_ATTRIBUTE_REPARSE_POINT
  ${If} $3 <> 0
    RMDir "$0"
    Delete "$0"
    Goto qirtas_dt_done
  ${EndIf}
  ClearErrors
  FindFirst $1 $2 "$0\*"
  qirtas_dt_next:
    ${If} $2 == ""
      Goto qirtas_dt_close
    ${EndIf}
    ${If} $2 != "."
    ${AndIf} $2 != ".."
      System::Call 'kernel32::GetFileAttributesW(w "$0\$2") i .r3'
      ${If} $3 <> -1
        IntOp $3 $3 & 0x410 ; REPARSE_POINT | DIRECTORY
        ${If} $3 = 0x10
          Push "$0\$2"
          Call ${PREFIX}QirtasDeleteTree
        ${ElseIf} $3 <> 0
          RMDir "$0\$2"
          Delete "$0\$2"
        ${Else}
          Delete "$0\$2"
        ${EndIf}
      ${EndIf}
    ${EndIf}
    FindNext $1 $2
    Goto qirtas_dt_next
  qirtas_dt_close:
  FindClose $1
  RMDir "$0"
  qirtas_dt_done:
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
!macroend
; <<< QirtasDeleteTree

!ifdef BUILD_UNINSTALLER
!insertmacro QirtasDeleteTreeFunction "un."

Var QirtasDeleteUserData
Var QirtasCleanupFailures
Var QirtasChoicePage
Var QirtasAppOnlyRadio
Var QirtasDeleteDataRadio
Var QirtasAppOnlyNote
Var QirtasDeleteDataNote
Var QirtasResultPage

; A branded welcome (the sidebar picture), then the keep-or-remove-data choice.
!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.QirtasChoicePageCreate un.QirtasChoicePageLeave
!macroend

!macro customUninstallPage
  UninstPage custom un.QirtasCleanupResultPageCreate
!macroend

!macro customUnInit
  ; Silent uninstall preserves profile data unless an explicit destructive
  ; switch is supplied. Support electron-builder's compatibility switch too.
  StrCpy $QirtasDeleteUserData "0"
  StrCpy $QirtasCleanupFailures ""
  ${GetParameters} $R0

  ClearErrors
  ${GetOptions} $R0 "/DELETEUSERDATA" $R1
  ${IfNot} ${Errors}
    StrCpy $QirtasDeleteUserData "1"
  ${EndIf}

  ClearErrors
  ${GetOptions} $R0 "--delete-app-data" $R1
  ${IfNot} ${Errors}
    StrCpy $QirtasDeleteUserData "1"
  ${EndIf}

!macroend

!macro customUnInstall
  ; Remove this folder from the system PATH. DeleteValue is a no-op when
  ; the value is absent, so a PATH that never contained the folder is left
  ; byte-identical; it runs outside the data-deletion choice because the PATH
  ; entry belongs to the app itself, not to the profile data.
  EnVar::SetHKLM
  EnVar::DeleteValue "PATH" "$INSTDIR\bin"
  Pop $R0

  ; App Paths (the "qirtas" name for Win+R and Start) belongs to the app as well.
  DeleteRegKey SHCTX "${QIRTAS_APPPATHS_KEY}"

  ; Only the app-owned ProgID, its Open-with values, its New-menu key and the .md
  ; default while it still names the app; the extension keys stay.
  DeleteRegKey SHCTX "Software\Classes\${QIRTAS_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "${QIRTAS_PROGID}"
  DeleteRegValue SHCTX "Software\Classes\.markdown\OpenWithProgids" "${QIRTAS_PROGID}"
  DeleteRegKey SHCTX "Software\Classes\.md\${QIRTAS_PROGID}"
  ReadRegStr $R0 SHCTX "Software\Classes\.md" ""
  ${If} $R0 == "${QIRTAS_PROGID}"
    DeleteRegValue SHCTX "Software\Classes\.md" ""
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'

  ${If} $QirtasDeleteUserData == "1"
    DetailPrint "Removing current-account app data."
    ; Electron profile data always belongs to the Windows account that launched
    ; the app, even when the program itself was installed for all users.
    SetShellVarContext current

    ; RedirectionGuard (ProcessRedirectionTrustPolicy = 16, enforce): from here on this
    ; process does not follow a junction that a non-administrator created, as Inno Setup
    ; 6.7 does for its own uninstaller. It closes the gap between QirtasDeleteTree's check
    ; and its delete. Windows without the policy refuses the call, and QirtasDeleteTree
    ; alone still never enters a link. The policy cannot be turned off again; nothing
    ; after this point needs to follow a user's junction.
    System::Call 'kernel32::SetProcessMitigationPolicy(i 16, *i 1, i 4)'
    Push "$APPDATA\qirtasreader"
    Call un.QirtasDeleteTree
    Push "$LOCALAPPDATA\qirtasreader"
    Call un.QirtasDeleteTree
    Call un.QirtasCollectCleanupFailures

    SetShellVarContext all
  ${Else}
    DetailPrint "Preserved current-account settings and app data."
  ${EndIf}
!macroend

Function un.QirtasSetPrimaryAction
  ${NSD_GetState} $QirtasDeleteDataRadio $R0
  GetDlgItem $R1 $HWNDPARENT 1
  ${If} $LANGUAGE == 1025
    SendMessage $R1 ${WM_SETTEXT} 0 "STR:إزالة"
  ${Else}
    SendMessage $R1 ${WM_SETTEXT} 0 "STR:Uninstall"
  ${EndIf}

  ${If} $R0 == ${BST_CHECKED}
    StrCpy $QirtasDeleteUserData "1"
    SetCtlColors $QirtasDeleteDataRadio "B42318" "transparent"
    SetCtlColors $QirtasDeleteDataNote "B42318" "transparent"
    SetCtlColors $QirtasAppOnlyRadio "000000" "transparent"
    SetCtlColors $QirtasAppOnlyNote "444444" "transparent"
  ${Else}
    StrCpy $QirtasDeleteUserData "0"
    SetCtlColors $QirtasAppOnlyRadio "005FB8" "transparent"
    SetCtlColors $QirtasAppOnlyNote "005FB8" "transparent"
    SetCtlColors $QirtasDeleteDataRadio "000000" "transparent"
    SetCtlColors $QirtasDeleteDataNote "444444" "transparent"
  ${EndIf}
FunctionEnd

Function un.QirtasChoiceChanged
  Pop $R0
  Call un.QirtasSetPrimaryAction
FunctionEnd

Function un.QirtasChoicePageCreate
  ${If} ${Silent}
    Abort
  ${EndIf}
  ; /DELETEUSERDATA or --delete-app-data already chose, as in the Inno uninstaller. The
  ; page's "app only" default would reset the choice, and electron-builder deletes the data
  ; for --delete-app-data whatever the page says.
  ${If} $QirtasDeleteUserData == "1"
    Abort
  ${EndIf}

  ; The page is RTL in Arabic, so its text is Arabic too (never English laid out RTL).
  ${If} $LANGUAGE == 1025
    nsDialogs::SetRTL 1
    StrCpy $R2 "اختر ما تريد إزالته"
    StrCpy $R3 "حدّد هل تريد الاحتفاظ ببيانات قارئ القرطاس."
    StrCpy $R4 "إزالة التطبيق فقط"
    StrCpy $R5 "تُحفظ الإعدادات وبيانات التطبيق لإعادة تثبيت لاحقة."
    StrCpy $R6 "إزالة التطبيق وكل بياناته"
    StrCpy $R7 "تُحذف الإعدادات والمسارات الأخيرة والأذونات والسجلات وبيانات الملف الشخصي وذاكرة التخزين المؤقت في حساب ويندوز الحالي."
    StrCpy $R8 "لا تُحذف مستندات ‎Markdown‏ الخاصة بك أبدًا."
  ${Else}
    StrCpy $R2 "Choose what to remove"
    StrCpy $R3 "Select whether Qirtas Reader should keep its app data."
    StrCpy $R4 "Remove app only"
    StrCpy $R5 "Keep settings and app data for a future reinstall."
    StrCpy $R6 "Remove app and all app data"
    StrCpy $R7 "Delete settings, recent paths, permissions, logs, profile data, and cache for this Windows account."
    StrCpy $R8 "Your Markdown documents are never deleted."
  ${EndIf}

  !insertmacro MUI_HEADER_TEXT "$R2" "$R3"
  nsDialogs::Create 1018
  Pop $QirtasChoicePage
  ${If} $QirtasChoicePage == error
    Abort
  ${EndIf}

  ; Same layout as the maintenance page: a radio with its caption under it. (Captions laid
  ; over group boxes did not paint, which left the page looking unfinished.)
  ${NSD_CreateRadioButton} 2u 8u 296u 12u "$R4"
  Pop $QirtasAppOnlyRadio
  ${NSD_CreateLabel} 18u 22u 280u 22u "$R5"
  Pop $QirtasAppOnlyNote

  ${NSD_CreateRadioButton} 2u 54u 296u 12u "$R6"
  Pop $QirtasDeleteDataRadio
  ${NSD_CreateLabel} 18u 68u 280u 32u "$R7"
  Pop $QirtasDeleteDataNote

  ${NSD_CreateLabel} 2u 116u 296u 18u "$R8"
  Pop $R0

  ${NSD_Check} $QirtasAppOnlyRadio
  ${NSD_OnClick} $QirtasAppOnlyRadio un.QirtasChoiceChanged
  ${NSD_OnClick} $QirtasDeleteDataRadio un.QirtasChoiceChanged
  Call un.QirtasSetPrimaryAction
  nsDialogs::Show
FunctionEnd

Function un.QirtasChoicePageLeave
  Call un.QirtasSetPrimaryAction
FunctionEnd

Function un.QirtasCollectCleanupFailures
  StrCpy $QirtasCleanupFailures ""

  IfFileExists "$APPDATA\qirtasreader\*.*" 0 qirtas_check_local ; populate $QirtasCleanupFailures when this root remains
    StrCpy $QirtasCleanupFailures "$APPDATA\qirtasreader"
  qirtas_check_local:

  IfFileExists "$LOCALAPPDATA\qirtasreader\*.*" 0 qirtas_check_done ; populate $QirtasCleanupFailures when this root remains
    ${If} $QirtasCleanupFailures == ""
      StrCpy $QirtasCleanupFailures "$LOCALAPPDATA\qirtasreader"
    ${Else}
      StrCpy $QirtasCleanupFailures "$QirtasCleanupFailures$\r$\n$LOCALAPPDATA\qirtasreader"
    ${EndIf}
  qirtas_check_done:
FunctionEnd

Function un.QirtasCleanupResultPageCreate
  ${If} ${Silent}
    Abort
  ${EndIf}
  ${If} $QirtasDeleteUserData != "1"
    Abort
  ${EndIf}

  ${If} $LANGUAGE == 1025
    nsDialogs::SetRTL 1
    StrCpy $R2 "تعذّرت إزالة بعض بيانات التطبيق"
    StrCpy $R3 "أُزيل قارئ القرطاس، لكن ويندوز أبقى المسارات المدرجة أدناه."
    StrCpy $R4 "أغلق أي برنامج يستخدم هذه المجلدات، ثم احذفها يدويًا:"
    StrCpy $R5 "لم تُمسّ مستندات ‎Markdown‏ الخاصة بك."
  ${Else}
    StrCpy $R2 "Some app data could not be removed"
    StrCpy $R3 "Qirtas Reader was uninstalled, but Windows kept the paths listed below."
    StrCpy $R4 "Close any program that is using these folders, then delete them manually:"
    StrCpy $R5 "Your Markdown documents were not touched."
  ${EndIf}

  ; Re-check after electron-builder's own uninstall section has finished so a
  ; successful retry cannot produce a stale warning.
  SetShellVarContext current
  Call un.QirtasCollectCleanupFailures
  SetShellVarContext all

  ${If} $QirtasCleanupFailures == ""
    Abort
  ${EndIf}

  !insertmacro MUI_HEADER_TEXT "$R2" "$R3"
  nsDialogs::Create 1018
  Pop $QirtasResultPage
  ${If} $QirtasResultPage == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0u 0u 300u 26u "$R4"
  Pop $R0
  ${NSD_CreateText} 0u 30u 300u 72u "$QirtasCleanupFailures"
  Pop $R0
  SendMessage $R0 ${EM_SETREADONLY} 1 0
  ${NSD_CreateLabel} 0u 110u 300u 24u "$R5"
  Pop $R0
  nsDialogs::Show
FunctionEnd
!endif

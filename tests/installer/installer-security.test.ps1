<#
  installer-security.test.ps1 — regression tests for installer security.
  These assertions inspect the real installer sources instead of a
  copied command runner so registry-controlled text cannot regain an elevated
  execution sink unnoticed.
#>

BeforeAll {
    $script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
    $script:Nsis = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\installer.nsh')
    $script:Inno = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\setup.iss')
    $script:Cleanup = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\scripts\cleanup.pas')
    $script:Messages = Get-Content -Raw -Encoding utf8 (Join-Path $RepoRoot 'build\installer\messages.iss')
    $script:Version = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\scripts\version-check.pas')
    $script:Build = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\build-installer.ps1')
    $script:PascalSelfTest = Get-Content -Raw (Join-Path $RepoRoot 'tests\installer\run-pascal-self-test.ps1')
    $script:ReleaseVm = Get-Content -Raw (Join-Path $RepoRoot 'tests\installer\run-release-vm-tests.ps1')
    $script:Package = Get-Content -Raw (Join-Path $RepoRoot 'package.json') | ConvertFrom-Json
    $script:ToolPolicy = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\toolchain-policy.json') | ConvertFrom-Json
    $script:SourcePolicy = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\source-manifest-policy.json') | ConvertFrom-Json
    . (Join-Path $RepoRoot 'build\installer\build-policy.ps1')
}

Describe 'Verified installer build chain' {
    It 'does not resolve ISCC from PATH and requires the pinned signed compiler' {
        $Build | Should -Not -Match 'Get-Command\s+iscc'
        $ToolPolicy.isccVersion | Should -Be '6.3.3'
        $ToolPolicy.isccSigner | Should -Be 'Open Source Developer, Martijn Laan'
        $ToolPolicy.isccSha256 | Should -Be 'BF65156E415096B4B524EA7A8646D1E5B4FF7817FE8BA5DFC142A637640AE7D3'
        $signer = 'CN=Open Source Developer, Martijn Laan'
        $hash = $ToolPolicy.isccSha256
        { Assert-IsccPolicy -Path 'C:\Program Files\Inno Setup 6\ISCC.exe' -Sha256 $hash -SignatureStatus Valid -SignerSubject $signer -AllowedRoots @('C:\Program Files\Inno Setup 6') -Policy $ToolPolicy } | Should -Not -Throw
        { Assert-IsccPolicy -Path 'C:\Users\me\ISCC.exe' -Sha256 $hash -SignatureStatus Valid -SignerSubject $signer -AllowedRoots @('C:\Program Files\Inno Setup 6') -Policy $ToolPolicy } | Should -Throw
        { Assert-IsccPolicy -Path 'C:\Program Files\Inno Setup 6\ISCC.exe' -Sha256 ('0' * 64) -SignatureStatus Valid -SignerSubject $signer -AllowedRoots @('C:\Program Files\Inno Setup 6') -Policy $ToolPolicy } | Should -Throw
        { Assert-IsccPolicy -Path 'C:\Program Files\Inno Setup 6\ISCC.exe' -Sha256 $hash -SignatureStatus HashMismatch -SignerSubject $signer -AllowedRoots @('C:\Program Files\Inno Setup 6') -Policy $ToolPolicy } | Should -Throw
    }

    It 'uses the same trusted compiler policy for the Pascal self-test harness' {
        $PascalSelfTest | Should -Not -Match 'Get-Command\s+iscc'
        $PascalSelfTest | Should -Not -Match 'LOCALAPPDATA'
        $PascalSelfTest | Should -Match 'Get-TrustedIscc'
        $PascalSelfTest | Should -Match 'toolchain-policy\.json'
    }

    It 'isolates Pascal self-test executables in a nonce-scoped temporary directory' {
        $PascalSelfTest | Should -Match '\$outputRoot\s*=.*Qirtas-Reader-SelfTest-'
        $PascalSelfTest | Should -Match '"/O\$outputRoot"'
        $PascalSelfTest | Should -Match 'finally\s*\{[\s\S]*Remove-Item -LiteralPath \$outputRoot -Recurse -Force'
    }

    It 'commits an exact Electron payload inventory and blocks direct Inno compilation' {
        $SourcePolicy.electronVersion | Should -Be $Package.devDependencies.electron -Because 'the Inno payload pin must track package.json, not a hand-synced literal'
        # Electron 44 ships no libEGL.dll / libGLESv2.dll (ANGLE is static).
        # electronLanguages keeps only en-US and ar, dropping 53 locale files: 73 - 53.
        $SourcePolicy.files.Count | Should -Be 20
        @($SourcePolicy.files | Select-Object -Unique).Count | Should -Be 20
        $SourcePolicy.files | Should -Contain 'resources/app.asar'
        $SourcePolicy.files | Should -Contain 'resources/markdown-file-icon.ico'
        $Inno | Should -Match '#ifndef VerifiedStaging'
        $Build | Should -Match '/DVerifiedStaging=1'
    }

    It 'copies only manifest-listed files into a new staging directory and verifies hashes' {
        $root = Join-Path $TestDrive 'source'
        $stage = Join-Path $TestDrive 'stage'
        New-Item -ItemType Directory -Path (Join-Path $root 'resources') -Force | Out-Null
        Set-Content -LiteralPath (Join-Path $root 'one.bin') -Value 'one'
        Set-Content -LiteralPath (Join-Path $root 'resources\two.bin') -Value 'two'
        Set-Content -LiteralPath (Join-Path $root 'unlisted.bin') -Value 'exclude'
        $files = @('one.bin', 'resources/two.bin') | ForEach-Object {
            $item = Get-Item -LiteralPath (Join-Path $root $_)
            [ordered]@{ path = $_; length = $item.Length; sha256 = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash }
        }
        $created = New-VerifiedStaging -SourceRoot $root -StagingRoot $stage -Files $files
        $created | Should -Be (Resolve-Path $stage).Path
        Test-Path -LiteralPath (Join-Path $stage 'one.bin') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $stage 'resources\two.bin') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $stage 'unlisted.bin') | Should -BeFalse
    }

    It 'compiles into nonce-scoped output before publishing the stable installer name' {
        $Build | Should -Match '\$compilerOutputRoot\s*=\s*Join-Path \$distRoot "\.inno-output-\$nonce"'
        $Build | Should -Match '"/O\$compilerOutputRoot"'
        $Build | Should -Match '\$compiledOutFile\s*=\s*Join-Path \$compilerOutputRoot'
        $Build | Should -Match 'Move-Item -LiteralPath \$compiledOutFile -Destination \$outFile'
        $Build | Should -Match 'Remove-InstallerScratch -Path \$compilerOutputRoot'

        $outputScratch = Join-Path $TestDrive ('.inno-output-' + ('a' * 32))
        New-Item -ItemType Directory -Path $outputScratch | Out-Null
        { Remove-InstallerScratch -Path $outputScratch -DistRoot $TestDrive } | Should -Not -Throw
        Test-Path -LiteralPath $outputScratch | Should -BeFalse
    }

    It 'uses the exact public Inno artifact names' {
        $Build | Should -Match '\$outputBase\s*=\s*"Qirtas-Reader-\$Version-Windows-Inno-x64"'
        $Build | Should -Match '"\$outputBase\.exe"'
        $Build | Should -Match '"\$outputBase\.source-manifest\.json"'
        $Inno | Should -Match 'OutputBaseFilename=Qirtas-Reader-\{#AppVersion\}-Windows-Inno-x64'
        $Inno | Should -Match '#define MyAppURL\s+"https://github\.com/Ali-Ghazwani/Qirtas-Reader"'
    }

    It 'fails closed when release signing inputs or signatures are missing' {
        $Build | Should -Match '\[switch\]\$RequireSigned'
        $Build | Should -Match '\[string\]\$CertificateSha1'
        $Build | Should -Match '\[string\]\$SignToolPath'
        $Build | Should -Match 'Get-PackagedFileManifest[^\r\n]*-RequireSigned:\$RequireSigned'
        $Build | Should -Match 'Get-TrustedSignTool'
        $Build | Should -Match '/DReleaseSigning=1'
        $Build | Should -Match '/Sqirtas='
        $Build | Should -Match 'Assert-ReleaseSignature'
        $Inno | Should -Match '#ifdef ReleaseSigning[\s\S]*SignTool=qirtas[\s\S]*SignedUninstaller=yes[\s\S]*#endif'

        { Assert-ReleaseSignatureMetadata -Status Valid -SignerSubject 'CN=Ali Ghazwani' -Thumbprint ('A' * 40) -ExpectedThumbprint ('A' * 40) -Timestamped $true -ExpectedSigner 'Ali Ghazwani' } | Should -Not -Throw
        { Assert-ReleaseSignatureMetadata -Status NotSigned -SignerSubject '' -Thumbprint '' -ExpectedThumbprint ('A' * 40) -Timestamped $false -ExpectedSigner 'Ali Ghazwani' } | Should -Throw
        { Assert-ReleaseSignatureMetadata -Status Valid -SignerSubject 'CN=Someone Else' -Thumbprint ('A' * 40) -ExpectedThumbprint ('A' * 40) -Timestamped $true -ExpectedSigner 'Ali Ghazwani' } | Should -Throw
        { Assert-ReleaseSignatureMetadata -Status Valid -SignerSubject 'CN=Ali Ghazwani' -Thumbprint ('B' * 40) -ExpectedThumbprint ('A' * 40) -Timestamped $true -ExpectedSigner 'Ali Ghazwani' } | Should -Throw
        { Assert-ReleaseSignatureMetadata -Status Valid -SignerSubject 'CN=Ali Ghazwani' -Thumbprint ('A' * 40) -ExpectedThumbprint ('A' * 40) -Timestamped $false -ExpectedSigner 'Ali Ghazwani' } | Should -Throw
    }
}

Describe 'Elevated installer command boundaries' {
    It 'NSIS never executes a command read from the registry, only fixed-name uninstallers in HKLM-registered local folders' {
        $Nsis | Should -Not -Match 'QuietUninstallString'
        $Nsis | Should -Not -Match 'RemovePreviousInstall'
        $code = ($Nsis -split "`r?`n" | Where-Object { $_ -notmatch '^\s*;' }) -join "`n"
        $code | Should -Not -Match 'UninstallString'
        $code | Should -Not -Match '(?m)^\s*(ExecShell\w*|ExecDos|nsExec::\w+|ShellExecWait)\b'
        # An install location is read for ONE purpose: finding the folder of a copy whose
        # program file exists (a leftover registration is not an installation). It is read into
        # $1 inside the detection macro only; HKCU is read for the Inno copy only, and that
        # one never keeps its folder (nothing is ever run from a user-writable registration).
        foreach ($line in ($code -split "`n" | Where-Object { $_ -match 'InstallLocation' })) {
            $line | Should -Match '^\s*ReadRegStr \$1 (HKLM|HKCU) "[^"]+" "InstallLocation"\s*$'
        }
        $detect = [regex]::Match($code, '(?s)!macro QirtasDetectInstalledVersion(.*?)!macroend').Groups[1].Value
        $init = [regex]::Match($code, '(?s)!macro customInit\n(.*?)!macroend').Groups[1].Value
        ([regex]::Matches($code, 'InstallLocation')).Count | Should -Be ([regex]::Matches($detect, 'InstallLocation')).Count
        foreach ($body in @($detect, $init)) {
            $body | Should -Not -Match '(?m)^\s*(Exec\w*|Delete|RMDir|Rename|CopyFiles|nsExec::\w+|ShellExecWait)\b'
        }
        # The folder variables are filled from the detection of an HKLM registration only.
        $detect | Should -Match '(?s)ReadRegStr \$1 HKLM "Software\\\$\{QIRTAS_EB_UNINSTALL_KEY\}" "InstallLocation".*?StrCpy \$QirtasDetectedDir \$1'
        $detect | Should -Match '(?s)ReadRegStr \$1 HKLM "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\\$\{QIRTAS_INNO_UNINSTALL_KEY\}" "InstallLocation".*?StrCpy \$QirtasOtherDir \$1'
        ([regex]::Matches($code, 'StrCpy \$Qirtas(Detected|Other)Dir \$1')).Count | Should -Be 2
        ([regex]::Matches($code, '\$Qirtas(Detected|Other)Dir')).Count | Should -BeGreaterThan 2
        # The only program the setup runs: the two uninstallers, each by a fixed file name inside
        # a folder that passed the local-drive check and a FileExists check.
        $exec = @($code -split "`n" | Where-Object { $_ -match '^\s*ExecWait\b' })
        $exec.Count | Should -Be 2
        $exec[0].Trim() | Should -Be "ExecWait '""`$PLUGINSDIR\qirtas-uninstall.exe"" /allusers _?=`$QirtasDetectedDir'"
        $exec[1].Trim() | Should -Be "ExecWait '""`$QirtasOtherDir\unins000.exe"" /VERYSILENT /NORESTART /SUPPRESSMSGBOXES'"
        $own = [regex]::Match($code, '(?s)Function QirtasUninstallOwnCopy(.*?)FunctionEnd').Groups[1].Value
        $own | Should -Match '(?s)QirtasLocalFolder "\$QirtasDetectedDir".*?\$\{FileExists\} "\$QirtasDetectedDir\\Uninstall \$\{PRODUCT_FILENAME\}\.exe".*?CopyFiles /SILENT "\$QirtasDetectedDir\\Uninstall \$\{PRODUCT_FILENAME\}\.exe" "\$PLUGINSDIR\\qirtas-uninstall\.exe".*?ExecWait'
        $other = [regex]::Match($code, '(?s)Function QirtasReplaceOtherCopy(.*?)FunctionEnd').Groups[1].Value
        $other | Should -Match '(?s)\$QirtasOtherSource != "inno".*?QirtasLocalFolder "\$QirtasOtherDir".*?\$\{FileExists\} "\$QirtasOtherDir\\unins000\.exe".*?ExecWait'
        # A network share or a bare drive root can never be the folder.
        $code | Should -Match '(?s)!macro QirtasLocalFolder.*?\$R7 > 3.*?\$R8 == ":".*?\$R9 == "\\"'
    }

    It 'Inno detects versions but exposes no registry-command execution path' {
        $Inno | Should -Not -Match 'gExistingUninstaller'
        $Inno | Should -Not -Match 'RunExistingUninstaller'
        $Inno | Should -Not -Match '\bSplitCommand\s*\('
        $Inno | Should -Not -Match '\bExec\s*\(Exe\s*,'
        $Version | Should -Not -Match 'QuietUninstallString'
        $Version | Should -Not -Match 'UninstallString'
    }

    It 'NSIS maintenance page reads versions read-only and names Windows Settings only for a copy installed for one account' {
        # Detection exists and reads only the DisplayVersion value of the two known keys.
        # (The detect block is an !macro, not a Function, and the runtime language
        # selection is $LANGUAGE == 1025 inside customInit — per the file's own note.)
        $Nsis | Should -Match '!macro QirtasDetectInstalledVersion'
        $Nsis | Should -Match 'DisplayVersion'
        $Nsis | Should -Match 'QIRTAS_EB_UNINSTALL_KEY'
        $Nsis | Should -Match 'QIRTAS_INNO_UNINSTALL_KEY'
        # A copy that exists only for one other account cannot be removed from here; the page
        # says where to remove it, by text (never by opening Settings).
        $Nsis | Should -Match 'Installed apps'
        # Localized prompts ship in both UI languages, selected at runtime.
        $Nsis | Should -Match '\$LANGUAGE == 1025'
        $Nsis | Should -Match '\$LANGUAGE == 1025[\s\S]*\$LANGUAGE == 1025'
    }

    It 'NSIS detection ignores a registration whose program file is gone' {
        # An uninstall that stopped part-way (or a copy deleted by hand) leaves the uninstall
        # key with its DisplayVersion; the setup then offered "Repair" for an app that was not
        # there. A copy counts as installed only when its program file exists at the
        # InstallLocation recorded in the same hive.
        $detect = [regex]::Match($Nsis, '(?s)!macro QirtasDetectInstalledVersion(.*?)!macroend').Groups[1].Value
        $detect | Should -Match 'ReadRegStr \$1 HKLM "Software\\\$\{QIRTAS_EB_UNINSTALL_KEY\}" "InstallLocation"'
        # This setup installs per machine only, so its own copy has no per-user registration to read.
        $detect | Should -Not -Match 'HKCU "Software\\\$\{QIRTAS_EB_UNINSTALL_KEY\}"'
        $detect | Should -Match '\$\{QIRTAS_INNO_UNINSTALL_KEY\}" "InstallLocation"'
        $detect | Should -Match '\$\{IfNot\} \$\{FileExists\} "\$1\\\$\{PRODUCT_FILENAME\}\.exe"'
        $detect | Should -Match 'StrCpy \$QirtasDetectedVersion ""'
    }

    It 'NSIS refuses a silent downgrade of a newer copy, like the Inno setup' {
        # Silent: the maintenance page never runs, so customInit compares the versions itself and
        # stops with an error level when the installed copy is newer.
        $init = [regex]::Match($Nsis, '(?s)!macro customInit\r?\n(.*?)!macroend').Groups[1].Value
        $init | Should -Match '(?s)\$\{If\} \$\{Silent\}.*!insertmacro QirtasDetectInstalledVersion.*\$\{If\} \$QirtasDetectedVersion != ""\s+!insertmacro QirtasVersionCompare "\$QirtasDetectedVersion" "\$\{VERSION\}" \$R9\s+\$\{If\} \$R9 == 1\s+SetErrorLevel 2\s+Quit'
    }

    It 'NSIS refuses a copy only the Inno installer installed, assisted and silent' {
        # One live install: the Inno copy is never upgraded over (that orphaned its
        # registration), so the Inno probes feed $QirtasOther*, never the own-install result.
        $detect = [regex]::Match($Nsis, '(?s)!macro QirtasDetectInstalledVersion(.*?)!macroend').Groups[1].Value
        $detect | Should -Match 'StrCpy \$QirtasOtherSource "inno"'
        $detect | Should -Match 'StrCpy \$QirtasOtherSource "inno-user"'
        $detect | Should -Not -Match 'StrCpy \$QirtasDetectedSource "inno'
        # Silent: the maintenance page never runs, so customInit stops the setup with an error level.
        $init = [regex]::Match($Nsis, '(?s)!macro customInit\r?\n(.*?)!macroend').Groups[1].Value
        $init | Should -Match '(?s)\$\{If\} \$\{Silent\}.*!insertmacro QirtasDetectInstalledVersion.*\$QirtasOtherVersion != "".*SetErrorLevel 2\s+Quit'
        # Assisted: an all-users copy is replaced through its own uninstaller (data kept); a copy
        # installed for one account only can only be left alone, so every choice leaves the setup.
        $create = [regex]::Match($Nsis, '(?s)Function QirtasMaintenancePageCreate(.*?)FunctionEnd').Groups[1].Value
        $create | Should -Match 'StrCpy \$QirtasMaintMode "other"'
        $create | Should -Match 'StrCpy \$QirtasMaintMode "otheruser"'
        $leave = [regex]::Match($Nsis, '(?s)Function QirtasMaintenancePageLeave(.*?)FunctionEnd').Groups[1].Value
        $leave | Should -Match '(?s)\$\{If\} \$QirtasMaintMode == "otheruser"\s+Quit\s+\$\{EndIf\}'
        $leave | Should -Match '(?s)\$\{If\} \$QirtasMaintMode == "other".*?Call QirtasReplaceOtherCopy'
        $leave | Should -Not -Match 'ms-settings'
        $replace = [regex]::Match($Nsis, '(?s)Function QirtasReplaceOtherCopy(.*?)FunctionEnd').Groups[1].Value
        $replace | Should -Not -Match 'DeleteUserData|RMDir|Delete\b'
    }

    It 'Inno detection ignores a registration whose program file is gone' {
        # Same rule as the NSIS page: a version counts only when the program file is in the
        # install folder recorded in the same registry view (read, then FileExists; never run).
        $Version | Should -Match 'function GetPresentInstalledVersion\('
        $Version | Should -Match "RegQueryStringValue\(Root, LocationKey, 'InstallLocation', Location\)"
        $Version | Should -Match 'FileExists\(AddBackslash\(Location\) \+ ExeName\)'
        $Version | Should -Not -Match "Pos\('\|'"
        $Inno | Should -Match "GetPresentInstalledVersion\(UNINSTALL_KEY, UNINSTALL_KEY, '\{#MyAppExe\}', IsAdminInstallMode\)"
        # The other installer's copy is looked for in both hives; it can only refuse.
        $Inno | Should -Match "GetPresentInstalledVersionAnyHive\(EB_NSIS_KEY, EB_INSTALL_KEY, '\{#MyAppExe\}'\)"
        $anyHive = [regex]::Match($Version, '(?s)function GetPresentInstalledVersionAnyHive\(.*?\r?\nend;').Value
        $anyHive | Should -Match 'ExeName, True\)'
        $anyHive | Should -Match 'ExeName, False\)'
        # Its own copy installed for the other scope also refuses: a second row otherwise.
        $Inno | Should -Match "GetPresentInstalledVersion\(UNINSTALL_KEY, UNINSTALL_KEY, '\{#MyAppExe\}', not IsAdminInstallMode\)"
    }

    It 'the two installers detect each other under the same GUIDs' {
        $Package.build.appId | Should -Be 'com.alighazwani.qirtasreader'
        # electron-builder derives the uninstall key, the install key and the mutex from this GUID.
        $Package.build.nsis.guid | Should -Be '9a8cd1d9-6918-5384-abd6-aea46f3c8ba7'
        # Both installers look for the NSIS copy under that same GUID.
        $guid = [regex]::Escape($Package.build.nsis.guid)
        $Nsis | Should -Match "!define QIRTAS_EB_UNINSTALL_KEY\s+""$guid"""
        $Inno | Should -Match "EB_NSIS_KEY\s+= 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\$guid';"
        $Inno | Should -Match "EB_INSTALL_KEY = 'Software\\$guid';"
        # The Inno AppId is spelled the same way in [Setup], the [Code] key and the NSIS copy.
        $innoGuid = '5A4EA789-8742-4354-9CFD-204F4228FE8C'
        $Inno | Should -Match ('#define RawGuidNoBrace "' + $innoGuid + '"')
        $Inno | Should -Match ('UNINSTALL_KEY = ''Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\\{' + $innoGuid + '\}_is1'';')
        $Nsis | Should -Match ('!define QIRTAS_INNO_UNINSTALL_KEY "\{' + $innoGuid + '\}_is1"')
        $detect = [regex]::Match($Nsis, '(?s)!macro QirtasDetectInstalledVersion(.*?)!macroend').Groups[1].Value
        # All three views (its own all-users copy, the Inno copy in both hives): a leftover
        # registration counts only when the program file is there.
        ([regex]::Matches($detect, '\$\{IfNot\} \$\{FileExists\} "\$1\\\$\{PRODUCT_FILENAME\}\.exe"')).Count | Should -Be 3
    }

    It 'Inno names the app and its program file' {
        $Inno | Should -Match '#define MyAppName\s+"Qirtas Reader"'
        $Inno | Should -Match '#define MyAppExe\s+"Qirtas Reader\.exe"'
        $Inno | Should -Not -Match '(?m)^\[InstallDelete\]'
    }

    It 'both installers present a license page' {
        $PkgJson = Get-Content -Raw (Join-Path $RepoRoot 'package.json') | ConvertFrom-Json
        $PkgJson.build.nsis.license | Should -Be 'installer/LICENSE-INSTALLER.rtf'
        $Inno | Should -Match '(?m)^LicenseFile='
        Test-Path (Join-Path $RepoRoot 'build\installer\LICENSE-INSTALLER.rtf') | Should -BeTrue
    }

    It 'PATH is a checked-by-default task, idempotent via EnVar, and removed on uninstall' {
        # The page sits in electron-builder's after-directory slot; the task is checked by
        # default (as VS Code and Git for Windows do) and the person can untick it.
        $Nsis | Should -Match '!macro customPageAfterChangeDir'
        $Nsis | Should -Match 'Page custom QirtasTasksPageCreate QirtasTasksPageLeave'
        $Nsis | Should -Match 'QirtasPathCheck'
        $Nsis | Should -Match '\$\{NSD_Check\} \$QirtasPathCheck'
        # Machine-level writes go through the EnVar plugin (preserves REG_EXPAND_SZ,
        # appends only when absent, broadcasts WM_SETTINGCHANGE) — never raw registry
        # string surgery.
        $Nsis | Should -Match 'EnVar::SetHKLM'
        $Nsis | Should -Match 'EnVar::AddValueEx "PATH" "\$INSTDIR\\bin"' # The bin folder
        $Nsis | Should -Match 'EnVar::DeleteValue "PATH" "\$INSTDIR\\bin"'
        # The install-time write is gated on the choice; a silent install passes /no-path to skip it.
        $Nsis | Should -Match '\$\{If\} \$QirtasAddToPath == "1"'
        $Nsis | Should -Match '"/no-path"'
        # The tasks page must abort in silent mode like every other custom page.
        ($Nsis -split 'Function QirtasTasksPageCreate')[1] | Should -Match '\$\{If\} \$\{Silent\}'
        # The Leave callback sets the variable from the checkbox either way, so Next -> Back -> Next
        # keeps what the person last chose.
        $leaveTasks = (($Nsis -split 'Function QirtasTasksPageLeave')[1] -split 'FunctionEnd')[0]
        $leaveTasks | Should -Match '\$\{NSD_GetState\} \$QirtasPathCheck'
        $leaveTasks | Should -Match 'StrCpy \$QirtasAddToPath "1"'
        $leaveTasks | Should -Match 'StrCpy \$QirtasAddToPath "0"'
    }

    # PATH is on by default for assisted, silent and upgrade installs alike; /no-path is the
    # one way to skip it without the wizard.
    It 'adds the app to PATH by default and honours /no-path, silent installs included' {
        $init = [regex]::Match($Nsis, '(?s)!macro customInit\r?\n(.*?)!macroend').Groups[1].Value
        $init | Should -Match '(?s)StrCpy \$QirtasAddToPath "1".*?"/no-path".*?StrCpy \$QirtasAddToPath "0"'
        # No PATH state is read back from an old install: the setup adds the entry again on every install.
        $init | Should -Not -Match 'EnVar::Check'
        $Nsis | Should -Not -Match 'QirtasPathWasOn'
        # The uninstall still removes its own folder: the install side re-adds the new one.
        $unin = [regex]::Match($Nsis, '(?s)!macro customUnInstall\r?\n(.*?)!macroend').Groups[1].Value
        $unin | Should -Not -Match 'isUpdated'
    }

    # The tasks page tells the person what the task does, in the page language.
    It 'describes the PATH task in English and Arabic and pre-checks it from the default' {
        $create = (($Nsis -split 'Function QirtasTasksPageCreate')[1] -split 'FunctionEnd')[0]
        $create | Should -Match '\$LANGUAGE == 1025'
        $create | Should -Match 'nsDialogs::SetRTL 1'
        $create | Should -Match 'command qirtas'
        $create | Should -Match '\$\{If\} \$QirtasAddToPath == "1"\s+\$\{NSD_Check\} \$QirtasPathCheck'
        $create.IndexOf('${NSD_Check} $QirtasPathCheck') | Should -BeGreaterThan $create.IndexOf('${NSD_CreateCheckbox}')
    }

    # App Paths: Win+R, Start and ShellExecute find "qirtas" without any PATH change.
    It 'registers and removes the App Paths entry for qirtas.exe' {
        $Nsis | Should -Match '!define QIRTAS_APPPATHS_KEY "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\qirtas\.exe"'
        $install = [regex]::Match($Nsis, '(?s)!macro customInstall\r?\n(.*?)!macroend').Groups[1].Value
        $install | Should -Match 'WriteRegStr SHCTX "\$\{QIRTAS_APPPATHS_KEY\}" "" "\$INSTDIR\\\$\{PRODUCT_FILENAME\}\.exe"'
        $install | Should -Match 'WriteRegStr SHCTX "\$\{QIRTAS_APPPATHS_KEY\}" "Path" "\$INSTDIR"'
        $unin = [regex]::Match($Nsis, '(?s)!macro customUnInstall\r?\n(.*?)!macroend').Groups[1].Value
        $unin | Should -Match 'DeleteRegKey SHCTX "\$\{QIRTAS_APPPATHS_KEY\}"'
    }

    # The install folder also holds ffmpeg.dll, vulkan-1.dll and other DLLs that
    # programs searching PATH would find, and its only command has a space in its name.
    It 'puts only a bin folder with a space-free qirtas.cmd on PATH, and removes both entries' {
        $install = [regex]::Match($Nsis, '(?s)!macro customInstall\r?\n(.*?)!macroend').Groups[1].Value
        $install | Should -Match 'FileOpen \$R1 "\$INSTDIR\\bin\\qirtas\.cmd" w'
        $install | Should -Match 'start "" "%~dp0\.\.\\\$\{PRODUCT_FILENAME\}\.exe" %\*'
        $install | Should -Match 'EnVar::AddValueEx "PATH" "\$INSTDIR\\bin"'
        $install | Should -Not -Match 'EnVar::AddValueEx "PATH" "\$INSTDIR"'
        $unin = [regex]::Match($Nsis, '(?s)!macro customUnInstall\r?\n(.*?)!macroend').Groups[1].Value
        $unin | Should -Match 'EnVar::DeleteValue "PATH" "\$INSTDIR\\bin"'
        $unin | Should -Not -Match 'EnVar::DeleteValue "PATH" "\$INSTDIR"'
    }

    It 'relies on electron-builder removing the old version before customInstall runs' {
        $templates = Join-Path $RepoRoot 'node_modules\app-builder-lib\templates\nsis'
        $section = Get-Content -Raw (Join-Path $templates 'installSection.nsh')
        $section.IndexOf('!insertmacro uninstallOldVersion SHELL_CONTEXT') | Should -BeGreaterThan -1
        $section.IndexOf('!insertmacro uninstallOldVersion SHELL_CONTEXT') |
            Should -BeLessThan $section.IndexOf('!insertmacro customInstall')
    }

    It 'existing installations get a maintenance wizard page, never a modal MessageBox' {
        # The absolute contract: no MessageBox anywhere in the installer script —
        # version state is a wizard page with radio choices (Python/MSI maintenance
        # pattern; Git-style radio + sub-caption), never a wall of text.
        $Nsis | Should -Not -Match '(?m)^\s*MessageBox\b'
        $Nsis | Should -Match '!macro customWelcomePage'
        $Nsis | Should -Match 'Page custom QirtasMaintenancePageCreate QirtasMaintenancePageLeave'
        # The page skips itself on fresh installs and in silent mode.
        ($Nsis -split 'Function QirtasMaintenancePageCreate')[1] | Should -Match '\$\{If\} \$\{Silent\}'
        # The remove choice runs the real uninstaller (QirtasUninstallOwnCopy) and never sends the
        # person to the Windows Settings page.
        $Nsis | Should -Not -Match 'ms-settings'
        ($Nsis -split 'Function QirtasMaintenancePageLeave')[1] | Should -Match 'Call QirtasUninstallOwnCopy'
        # A fresh install starts with the branded welcome page (sidebar picture); with a copy
        # present the welcome page skips itself and the maintenance page is the first page.
        $Nsis | Should -Match '!insertmacro MUI_PAGE_WELCOME'
        $Nsis | Should -Match '!insertmacro MUI_UNPAGE_WELCOME'
        ($Nsis -split 'Function QirtasWelcomePre')[1] | Should -Match '(?s)!insertmacro QirtasDetectInstalledVersion.*?Abort'
        # Arabic wizard pages are truly RTL (the documented nsDialogs API).
        $Nsis | Should -Match 'nsDialogs::SetRTL 1'
    }

    It 'same-version setup offers repair or cancel without an elevated Remove action' {
        # The dialog text lives in messages.iss.
        $Inno | Should -Match "CustomMessage\('QirtasSameBody'\)"
        $Messages | Should -Match '(?m)^en\.QirtasSameBody=.*Repair.*reinstall the current version'
        $Inno | Should -Not -Match 'Remove.*uninstall Qirtas Reader from this PC'
        $Inno | Should -Not -Match "\['&Repair',\s*'Re&move'"
    }

    # Inno Setup 6.3.3 -- the pinned compiler -- labels only the non-Cancel
    # buttons. Its own TaskDialogMsgBox example passes two labels for
    # MB_YESNOCANCEL. Supplying a label for Cancel raises, at run time and only
    # once the matching branch is reached:
    #   Runtime error: Internal error: TaskDialogMsgBox: Invalid ButtonLabels.
    # Compiling cannot catch it, so the shape is asserted here instead.
    It 'never labels the Cancel button of an MB_OKCANCEL task dialog' {
        $calls = [regex]::Matches(
            $Inno,
            'TaskDialogMsgBox\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*?MB_OKCANCEL\s*,\s*\[(?<labels>[^\]]*)\]',
            'Singleline')
        $calls.Count | Should -BeGreaterThan 0
        foreach ($call in $calls) {
            $labels = $call.Groups['labels'].Value
            $count = ([regex]::Matches($labels, "'(?:[^']|'')*'")).Count
            $count | Should -Be 1 -Because "MB_OKCANCEL labels only the OK button; got [$labels]"
        }
    }
}

Describe 'Modern uninstall choices and complete current-account cleanup' {
    It 'Inno uses a labeled custom choice form instead of a Yes/No task dialog' {
        $Inno | Should -Not -Match 'CmdLineParamExists'
        $Inno | Should -Match 'function HasCommandLineParam'
        $Inno | Should -Match 'for I := 1 to ParamCount'
        $Inno | Should -Match 'CompareText\(ParamStr\(I\), Expected\)'
        $Inno | Should -Match 'function ShowUninstallChoiceForm:\s*Boolean'
        $Inno | Should -Match 'CreateCustomForm\(\)'
        $Inno | Should -Match "Caption\s*:=\s*CustomMessage\('QirtasChooseHeading'\)"
        $Inno | Should -Match "Caption\s*:=\s*CustomMessage\('QirtasAppOnly'\)"
        $Inno | Should -Match "Caption\s*:=\s*CustomMessage\('QirtasDeleteData'\)"
        $Messages | Should -Match '(?m)^en\.QirtasChooseHeading=Choose what to remove\r?$'
        $Messages | Should -Match '(?m)^en\.QirtasAppOnly=Remove app only\r?$'
        $Messages | Should -Match '(?m)^en\.QirtasDeleteData=Remove app and all app data\r?$'
        $Inno | Should -Match 'gAppOnlyRadio\.Checked\s*:=\s*True'
        $Inno | Should -Not -Match "TaskDialogMsgBox\(\s*'Choose how to uninstall Qirtas Reader'"
    }

    It 'NSIS uses a labeled custom choice page instead of a Yes/No message box' {
        $Nsis | Should -Match '!include\s+"nsDialogs\.nsh"'
        $Nsis | Should -Match '!macro customUnWelcomePage'
        $Nsis | Should -Match 'UninstPage custom un\.QirtasChoicePageCreate un\.QirtasChoicePageLeave'
        $Nsis | Should -Match '\$\{NSD_CreateRadioButton\}'
        $Nsis | Should -Match 'Choose what to remove'
        $Nsis | Should -Match 'Remove app only'
        $Nsis | Should -Match 'Remove app and all app data'
        $Nsis | Should -Match 'Your Markdown documents are never deleted\.'
        $Nsis | Should -Not -Match 'MessageBox\s+MB_YES'
    }

    It 'NSIS uninstall pages show Arabic text, not English laid out right-to-left' {
        $un = ($Nsis -split '!ifdef BUILD_UNINSTALLER')[1]
        # Page text comes from variables filled per language; no control gets a literal.
        $un | Should -Not -Match '(?m)^\s*(?:\$\{NSD_Create(?:Label|RadioButton)\}|!insertmacro MUI_HEADER_TEXT)\s[^\r\n]*"[^"$\r\n]*[A-Za-z][^"\r\n]*"'
        foreach ($fn in @('un.QirtasChoicePageCreate', 'un.QirtasCleanupResultPageCreate', 'un.QirtasSetPrimaryAction')) {
            $body = [regex]::Match($un, "(?s)Function $([regex]::Escape($fn))\r?\n(.*?)FunctionEnd").Groups[1].Value
            $body | Should -Match '(?s)\$\{If\} \$LANGUAGE == 1025.*\p{IsArabic}.*\$\{Else\}' -Because "$fn has Arabic text"
        }
    }

    It 'Inno shows its own dialogs and forms in Arabic on an Arabic Windows' {
        $messagesPath = Join-Path $RepoRoot 'build\installer\messages.iss'
        Test-Path -LiteralPath $messagesPath | Should -BeTrue
        $messages = Get-Content -Raw -Encoding utf8 $messagesPath
        # An Arabic language that keeps the built-in pages English and left-to-right
        # (no full Arabic message set ships), chosen from the Windows UI language.
        $Inno | Should -Match '(?m)^Name: "ar"; MessagesFile: "compiler:Default\.isl,ar\.isl"'
        $Inno | Should -Match '(?m)^ShowLanguageDialog=no\s*$'
        $Inno | Should -Match '(?m)^#include "messages\.iss"'
        (Get-Content -Raw (Join-Path $RepoRoot 'build\installer\ar.isl')) | Should -Not -Match '(?im)^RightToLeft=yes'
        # Every en. message has an ar. twin with Arabic text, and the reverse.
        $en = @([regex]::Matches($messages, '(?m)^en\.(\w+)=') | ForEach-Object { $_.Groups[1].Value })
        $ar = @([regex]::Matches($messages, '(?m)^ar\.(\w+)=') | ForEach-Object { $_.Groups[1].Value })
        $en.Count | Should -BeGreaterThan 20
        ($ar | Sort-Object) | Should -Be ($en | Sort-Object)
        foreach ($m in [regex]::Matches($messages, '(?m)^ar\.\w+=(.*)$')) { $m.Groups[1].Value | Should -Match '\p{IsArabic}' }
        # No user-facing English literal is left in the [Code] dialogs and forms.
        $Inno | Should -Not -Match "\.Caption\s*:=\s*'[^']*[A-Za-z]"
        $Inno | Should -Not -Match "TaskDialogMsgBox\(\s*(?:Format\()?'"
        $Inno | Should -Not -Match "\bMsgBox\(\s*'"
        $Dir = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\scripts\dir-validate.pas')
        $Dir | Should -Not -Match "Msg\s*:=\s*(?:Format\()?'[^']"
        # Every key the code asks for exists, and every Qirtas key is asked for.
        $code = $Inno + $Dir
        $used = @([regex]::Matches($code, "CustomMessage\('(\w+)'\)|\{cm:(\w+)") |
            ForEach-Object { if ($_.Groups[1].Success) { $_.Groups[1].Value } else { $_.Groups[2].Value } }) | Sort-Object -Unique
        foreach ($k in $used) { $en | Should -Contain $k -Because "the code uses message $k" }
        foreach ($k in @($en | Where-Object { $_ -like 'Qirtas*' })) { $used | Should -Contain $k -Because "messages.iss defines $k" }
    }

    It 'uses the stable unclipped Uninstall primary caption in both installer families' {
        $Inno | Should -Match "gActionButton\.Caption\s*:=\s*CustomMessage\('QirtasUninstall'\)"
        $Messages | Should -Match '(?m)^en\.QirtasUninstall=Uninstall\r?$'
        $Inno | Should -Not -Match "gActionButton\.Caption\s*:=\s*'Uninstall app only'"
        $Inno | Should -Not -Match "gActionButton\.Caption\s*:=\s*'Uninstall and delete app data'"
        $Nsis | Should -Match 'SendMessage\s+\$R1\s+\$\{WM_SETTEXT\}\s+0\s+"STR:Uninstall"'
        $Nsis | Should -Not -Match 'STR:Uninstall app only'
        $Nsis | Should -Not -Match 'STR:Uninstall and delete app data'
    }

    # An assisted NSIS uninstall with /DELETEUSERDATA or --delete-app-data showed
    # the choice page, whose "app only" default reset the flag, while electron-builder's own
    # --delete-app-data handling deleted the data anyway. Inno skips its form for the switch.
    It 'NSIS skips the uninstall choice page when a data-deletion switch was given' {
        $create = (($Nsis -split 'Function un\.QirtasChoicePageCreate')[1] -split 'FunctionEnd')[0]
        $code = ($create -split "`r?`n" | Where-Object { $_ -notmatch '^\s*;' }) -join "`n"
        $code | Should -Match '\$\{If\} \$\{Silent\}\s+Abort\s+\$\{EndIf\}\s+\$\{If\} \$QirtasDeleteUserData == "1"\s+Abort\s+\$\{EndIf\}'
    }

    It 'keeps silent removal safe and makes both destructive switches comprehensive' {
        $Inno | Should -Match "gKeepUserData\s*:=\s*not HasCommandLineParam\('/DELETEUSERDATA'\)"
        $Nsis | Should -Match '/DELETEUSERDATA'
        $Nsis | Should -Match '--delete-app-data'
        $Nsis | Should -Match '\$\{If\}\s+\$\{Silent\}'
    }

    It 'targets the actual Electron profile under the current shell context' {
        $Nsis | Should -Not -Match '\$installMode'
        $Nsis | Should -Match 'SetShellVarContext current[\s\S]*Push "\$APPDATA\\qirtasreader"\s+Call un\.QirtasDeleteTree'
        $Nsis | Should -Match 'Push "\$LOCALAPPDATA\\qirtasreader"\s+Call un\.QirtasDeleteTree[\s\S]*SetShellVarContext all'
        $Nsis | Should -Match 'IfFileExists "\$APPDATA\\qirtasreader\\\*\.\*"'
        $Nsis | Should -Match 'IfFileExists "\$LOCALAPPDATA\\qirtasreader\\\*\.\*"'
        $Cleanup | Should -Match "ExpandConstant\('\{userappdata\}\\qirtasreader'\)"
        $Cleanup | Should -Match "ExpandConstant\('\{localappdata\}\\qirtasreader'\)"
        $Nsis | Should -Not -Match '(?i)ProgramData|ProfileList'
    }

    It 'detects and reports incomplete destructive cleanup instead of claiming success' {
        $Nsis | Should -Match 'Var QirtasCleanupFailures'
        $Nsis | Should -Match '!macro customUninstallPage'
        $Nsis | Should -Match 'UninstPage custom un\.QirtasCleanupResultPageCreate'
        $Nsis | Should -Match 'IfFileExists.*QirtasCleanupFailures'
        $Cleanup | Should -Match 'function DeleteUserData\(KeepUserData: Boolean\): string'
        $Cleanup | Should -Match 'DirExists\(Path\)'
        $Inno | Should -Match 'gCleanupFailures\s*:=\s*DeleteUserData\(gKeepUserData\)'
        $Inno | Should -Match 'procedure ShowCleanupIncompleteForm'
    }

    # The exact cleanup target lists, read from cleanup.pas itself (the removed
    # PowerShell mirror compared a hard-coded copy with itself).
    It 'cleanup.pas keeps user data on request and removes exactly the app-owned targets' {
        $userData = [regex]::Match($Cleanup, '(?s)function DeleteUserData\(KeepUserData: Boolean\): string;(.*?)\r?\nend;').Groups[1].Value
        $userData | Should -Match "(?s)begin\s+Result := '';\s+if KeepUserData then\s+Exit;\s+RoamDir"
        @([regex]::Matches($userData, "ExpandConstant\('([^']+)'\)") | ForEach-Object { $_.Groups[1].Value }) | Should -Be @(
            '{userappdata}\qirtasreader'
            '{localappdata}\qirtasreader'
        )
        @([regex]::Matches($userData, 'CU_AddFailure\(Result, CU_DeleteAndCheck\((\w+)\)\)') | ForEach-Object { $_.Groups[1].Value }) |
            Should -Be @('RoamDir', 'LocalDir')

        $artifacts = [regex]::Match($Cleanup, '(?s)procedure CleanupArtifacts;(.*?)\r?\nend;').Groups[1].Value
        @([regex]::Matches($artifacts, "CU_DelFile\(ExpandConstant\('([^']+)'\)\)") | ForEach-Object { $_.Groups[1].Value }) | Should -Be @(
            '{userdesktop}\Qirtas Reader.lnk'
            '{commondesktop}\Qirtas Reader.lnk'
        )
        @([regex]::Matches($artifacts, "CU_DelTree\(ExpandConstant\('([^']+)'\)\)") | ForEach-Object { $_.Groups[1].Value }) | Should -Be @(
            '{autoprograms}\Qirtas Reader'
            '{commonprograms}\Qirtas Reader'
        )
        @([regex]::Matches($artifacts, "RegDeleteKeyIncludingSubkeys\((HK..), '([^']+)'\)") | ForEach-Object { "$($_.Groups[1].Value)\$($_.Groups[2].Value)" }) | Should -Be @(
            'HKLM\Software\Classes\.md\shell\Open with Qirtas Reader'
            'HKCU\Software\Classes\.md\shell\Open with Qirtas Reader'
            'HKLM\Software\Classes\.markdown\shell\Open with Qirtas Reader'
            'HKCU\Software\Classes\.markdown\shell\Open with Qirtas Reader'
            'HKLM\Software\Classes\Qirtas.Reader.Markdown'
            'HKCU\Software\Classes\Qirtas.Reader.Markdown'
            'HKLM\Software\Classes\.md\Qirtas.Reader.Markdown'
            'HKCU\Software\Classes\.md\Qirtas.Reader.Markdown'
        )
        @([regex]::Matches($artifacts, "FC_ReleaseDefault\((HK..), '([^']+)', '([^']+)'\)") | ForEach-Object { "$($_.Groups[1].Value)\$($_.Groups[2].Value)|$($_.Groups[3].Value)" }) | Should -Be @(
            'HKLM\Software\Classes\.md|Qirtas.Reader.Markdown'
            'HKCU\Software\Classes\.md|Qirtas.Reader.Markdown'
        )
        @([regex]::Matches($artifacts, "RegDeleteValue\((HK..), '([^']+)', '([^']+)'\)") | ForEach-Object { "$($_.Groups[1].Value)\$($_.Groups[2].Value)|$($_.Groups[3].Value)" }) | Should -Be @(
            'HKLM\Software\Classes\.md\OpenWithProgids|Qirtas.Reader.Markdown'
            'HKCU\Software\Classes\.md\OpenWithProgids|Qirtas.Reader.Markdown'
            'HKLM\Software\Classes\.markdown\OpenWithProgids|Qirtas.Reader.Markdown'
            'HKCU\Software\Classes\.markdown\OpenWithProgids|Qirtas.Reader.Markdown'
        )
        # Every delete goes through the forms counted above: one DelTree and one
        # DeleteFile (inside the helpers), 8 key and 4 value deletes in all; the .md default
        # goes through FC_ReleaseDefault in file-class.pas.
        ([regex]::Matches($Cleanup, '\bDelTree\(')).Count | Should -Be 1
        ([regex]::Matches($Cleanup, '\bDeleteFile\(')).Count | Should -Be 1
        ([regex]::Matches($Cleanup, '\bRegDeleteKey\w*\(')).Count | Should -Be 8
        ([regex]::Matches($Cleanup, '\bRegDeleteValue\(')).Count | Should -Be 4
        $Cleanup | Should -Not -Match '(?i)ProgramData|ProfileList'
    }

    It 'never derives cleanup targets from stored grants or Markdown paths' {
        $Nsis | Should -Not -Match '(?m)^\s*(?:RMDir|Delete)\b[^\r\n]*(?:capabilities\.json|\.(?:md|markdown)\b)'
        $Cleanup | Should -Not -Match '(?m)^\s*(?:CU_DelTree|CU_DelFile)\([^\r\n]*(?:capabilities\.json|\.(?:md|markdown)\b)'
        ($Nsis + $Cleanup) | Should -Not -Match '(?i)Users\\\*|ProfileList|FindFirst.*Users'
    }
}

Describe 'Markdown file association icon' {
    It 'keeps the document icon separate from all application and installer branding' {
        $Package.build.win.icon | Should -Be 'build/icons/icon.ico'
        $Package.build.nsis.installerIcon | Should -Be 'build/icons/icon.ico'
        $Package.build.nsis.uninstallerIcon | Should -Be 'build/icons/icon.ico'
        $Package.build.nsis.installerHeaderIcon | Should -Be 'build/icons/icon.ico'
        # The document icon is registered by installer.nsh (customInstall), not by
        # electron-builder's fileAssociations, which also set the extension default.
        $Nsis | Should -Match 'DefaultIcon" "" "\$INSTDIR\\resources\\markdown-file-icon\.ico,0"'
        $extra = @($Package.build.win.extraResources | Where-Object {
            $_.from -eq 'build/icons/markdown-file-icon.ico' -and $_.to -eq 'markdown-file-icon.ico'
        })
        $extra.Count | Should -Be 1
    }

    # Explorer lists New > Markdown Document only when .md names a ProgID that has a
    # ShellNew key, so the .md default is claimed, but only while no other program holds it.
    It 'registers an opt-in Inno ProgID, icon and New > Markdown Document, claiming .md only when free' {
        $Inno | Should -Match '(?m)^ChangesAssociations=yes\s*$'
        $Inno | Should -Match 'Software\\Classes\\Qirtas\.Reader\.Markdown\\DefaultIcon'
        $Inno | Should -Match '\{app\}\\resources\\markdown-file-icon\.ico,0'
        $Inno | Should -Match 'Software\\Classes\\Qirtas\.Reader\.Markdown\\shell\\open\\command'
        $Inno | Should -Match 'Software\\Classes\\\.md\\OpenWithProgids'
        $Inno | Should -Match 'Software\\Classes\\\.markdown\\OpenWithProgids'
        $Inno | Should -Match 'ValueName: "Qirtas\.Reader\.Markdown"'
        $Inno | Should -Match 'Flags: uninsdeletevalue'
        $Inno | Should -Not -Match 'Subkey: "Software\\Classes\\\.markdown"; ValueType: string; ValueName: ""'
        @([regex]::Matches($Inno, 'Subkey: "Software\\Classes\\\.md"; ValueType: string; ValueName: ""')).Count | Should -Be 1
        $Inno | Should -Match 'Subkey: "Software\\Classes\\\.md"; ValueType: string; ValueName: ""; ValueData: "Qirtas\.Reader\.Markdown"; Tasks: associatemd; Check: FC_ExtensionIsFree\(''\.md'', ''Qirtas\.Reader\.Markdown''\)'
        $Inno | Should -Match 'Subkey: "Software\\Classes\\\.md\\Qirtas\.Reader\.Markdown\\ShellNew"; ValueType: string; ValueName: "NullFile"; ValueData: ""; Flags: uninsdeletekey; Tasks: associatemd'
        $Inno | Should -Match '(?m)^#include "scripts\\file-class\.pas"'
    }

    It 'removes only app-owned ProgID and OpenWithProgids entries on uninstall' {
        $Cleanup.Contains("RegDeleteKeyIncludingSubkeys(HKLM, 'Software\Classes\Qirtas.Reader.Markdown');") | Should -BeTrue
        $Cleanup.Contains("RegDeleteKeyIncludingSubkeys(HKCU, 'Software\Classes\Qirtas.Reader.Markdown');") | Should -BeTrue
        foreach ($hive in @('HKLM', 'HKCU')) {
            foreach ($extension in @('.md', '.markdown')) {
                $line = "RegDeleteValue($hive, 'Software\Classes\$extension\OpenWithProgids', 'Qirtas.Reader.Markdown');"
                $Cleanup.Contains($line) | Should -BeTrue
            }
        }
        $Cleanup | Should -Not -Match "RegDeleteKeyIncludingSubkeys\(HK(?:LM|CU), 'Software\\Classes\\\.(?:md|markdown)'\)"
    }
    # Explorer lists New > Markdown Document only when .md names a ProgID with a ShellNew
    # key. The .md default is claimed only while free, and released only while it is the app's.
    It 'NSIS registers the app-owned ProgID, Open-with entries and New > Markdown Document' {
        $Package.build.PSObject.Properties.Name | Should -Not -Contain 'fileAssociations'
        $install = [regex]::Match($Nsis, '(?s)!macro customInstall\r?\n(.*?)!macroend').Groups[1].Value
        $install | Should -Match 'WriteRegStr SHCTX "Software\\Classes\\\$\{QIRTAS_PROGID\}\\DefaultIcon" "" "\$INSTDIR\\resources\\markdown-file-icon\.ico,0"'
        $install | Should -Match 'WriteRegStr SHCTX "Software\\Classes\\\$\{QIRTAS_PROGID\}\\shell\\open\\command" ""'
        $install | Should -Match 'WriteRegStr SHCTX "Software\\Classes\\\.md\\OpenWithProgids" "\$\{QIRTAS_PROGID\}" ""'
        $install | Should -Match 'WriteRegStr SHCTX "Software\\Classes\\\.markdown\\OpenWithProgids" "\$\{QIRTAS_PROGID\}" ""'
        $install | Should -Not -Match 'WriteRegStr SHCTX "Software\\Classes\\\.markdown" ""'
        @([regex]::Matches($install, 'WriteRegStr SHCTX "Software\\Classes\\\.md" ""')).Count | Should -Be 1
        $install | Should -Match '(?s)ReadRegStr \$R0 HKCR "\.md" ""\s+\$\{If\} \$R0 == ""\s+\$\{OrIf\} \$R0 == "\$\{QIRTAS_PROGID\}"\s+WriteRegStr SHCTX "Software\\Classes\\\.md" "" "\$\{QIRTAS_PROGID\}"\s+\$\{EndIf\}'
        $install | Should -Match 'WriteRegStr SHCTX "Software\\Classes\\\.md\\\$\{QIRTAS_PROGID\}\\ShellNew" "NullFile" ""'
        $Nsis | Should -Match '!define QIRTAS_PROGID "Qirtas\.Reader\.Markdown"'
        $unin = [regex]::Match($Nsis, '(?s)!macro customUnInstall\r?\n(.*?)!macroend').Groups[1].Value
        $unin | Should -Match 'DeleteRegKey SHCTX "Software\\Classes\\\$\{QIRTAS_PROGID\}"'
        $unin | Should -Match 'DeleteRegValue SHCTX "Software\\Classes\\\.md\\OpenWithProgids" "\$\{QIRTAS_PROGID\}"'
        $unin | Should -Match 'DeleteRegValue SHCTX "Software\\Classes\\\.markdown\\OpenWithProgids" "\$\{QIRTAS_PROGID\}"'
        $unin | Should -Not -Match 'DeleteRegKey SHCTX "Software\\Classes\\\.(?:md|markdown)"'
        $unin | Should -Match 'DeleteRegKey SHCTX "Software\\Classes\\\.md\\\$\{QIRTAS_PROGID\}"'
        $unin | Should -Match '(?s)ReadRegStr \$R0 SHCTX "Software\\Classes\\\.md" ""\s+\$\{If\} \$R0 == "\$\{QIRTAS_PROGID\}"\s+DeleteRegValue SHCTX "Software\\Classes\\\.md" ""\s+\$\{EndIf\}'
        @([regex]::Matches($unin, 'DeleteRegValue SHCTX "Software\\Classes\\\.(?:md|markdown)" ""')).Count | Should -Be 1
    }

    It 'makes the existing Inno context-menu verb use the document icon' {
        $matches = [regex]::Matches(
            $Inno,
            'Subkey: "Software\\Classes\\\.(?:md|markdown)\\shell\\Open with \{#MyAppName\}"; ValueType: string; ValueName: "Icon"; ValueData: "\{app\}\\resources\\markdown-file-icon\.ico,0"'
        )
        $matches.Count | Should -Be 2
    }

    It 'checks the installed icon and app-owned ProgID in the guarded release VM' {
        $ReleaseVm | Should -Match '\$fileIcon\s*=\s*Join-Path \$installRoot ''resources\\markdown-file-icon\.ico'''
        $ReleaseVm | Should -Match '\$defaultIconKey\s*=\s*if \(\$Kind -eq ''Inno''\)'
        $ReleaseVm | Should -Match 'Qirtas\.Reader\.Markdown\\DefaultIcon'
        $ReleaseVm | Should -Match 'Get-ItemPropertyValue -LiteralPath \$defaultIconKey'
        $ReleaseVm | Should -Match 'Markdown icon registry value does not resolve to the installed file icon'
    }
}
Describe 'Disposable-runner release uninstall gate' {
    It 'is hard-guarded to GitHub-hosted Windows CI and absolute installer inputs' {
        $ReleaseVm | Should -Match '\$env:CI\s*-ne\s*''true'''
        $ReleaseVm | Should -Match '\$env:GITHUB_ACTIONS\s*-ne\s*''true'''
        $ReleaseVm | Should -Match '\$env:RUNNER_ENVIRONMENT\s*-ne\s*''github-hosted'''
        $ReleaseVm | Should -Match '\$env:RUNNER_OS\s*-ne\s*''Windows'''
        $ReleaseVm | Should -Match '\[IO\.Path\]::IsPathFullyQualified\(\$InstallerPath\)'
        $ReleaseVm | Should -Match '\[ValidateSet\(''Inno'', ''NSIS''\)\]'
    }

    It 'exercises preserve and destructive modes without targeting documents' {
        $ReleaseVm | Should -Match 'Invoke-UninstallScenario[^\r\n]*-DeleteUserData:\$false'
        $ReleaseVm | Should -Match 'Invoke-UninstallScenario[^\r\n]*-DeleteUserData:\$true'
        $ReleaseVm | Should -Match '/DELETEUSERDATA'
        $ReleaseVm | Should -Match 'Join-Path \$env:APPDATA ''qirtasreader'''
        $ReleaseVm | Should -Match 'Join-Path \$env:LOCALAPPDATA ''qirtasreader'''
        $ReleaseVm | Should -Match 'external\.md'
        $ReleaseVm | Should -Match 'Get-FileHash'
        $ReleaseVm | Should -Match 'Assert-ReleaseSignature'
        $ReleaseVm | Should -Match 'signtool verification failed'
        $ReleaseVm | Should -Not -Match '(?i)Users\\\*|ProfileList|Get-ChildItem[^\r\n]+Users'
    }

    # The gate was never run, so text checks pinned code that died on its first path.
    It 'joins every path with Join-Path parent child, never an array as -Path' {
        $ast = [Management.Automation.Language.Parser]::ParseFile(
            (Join-Path $RepoRoot 'tests\installer\run-release-vm-tests.ps1'), [ref]$null, [ref]$null)
        $arrayJoins = @($ast.FindAll({
            param($node)
            $node -is [Management.Automation.Language.CommandAst] -and
                $node.GetCommandName() -eq 'Join-Path' -and
                @($node.CommandElements | Where-Object { $_ -is [Management.Automation.Language.ArrayLiteralAst] }).Count -gt 0
        }, $true))
        $arrayJoins.Count | Should -Be 0 -Because (($arrayJoins | ForEach-Object { $_.Extent.Text }) -join '; ')
    }

    It 'refuses a local unsigned run inside CI before touching the machine' {
        $script = Join-Path $RepoRoot 'tests\installer\run-release-vm-tests.ps1'
        $previousCi = $env:CI
        $previousGh = $env:GITHUB_ACTIONS
        try {
            foreach ($marker in @(@{ CI = 'true'; GH = $null }, @{ CI = $null; GH = 'true' })) {
                $env:CI = $marker.CI
                $env:GITHUB_ACTIONS = $marker.GH
                { & $script -InstallerPath (Join-Path $env:TEMP 'missing-installer.exe') -Kind Inno -LocalUnsigned } |
                    Should -Throw '-LocalUnsigned is refused in CI*'
            }
        } finally {
            $env:CI = $previousCi
            $env:GITHUB_ACTIONS = $previousGh
        }
    }

    It 'skips only the signature checks in a local unsigned run' {
        $ReleaseVm | Should -Match "DefaultParameterSetName = 'Signed'"
        $ReleaseVm | Should -Match 'if \(\$LocalUnsigned\) \{ Write-Warning "Signature not checked[^"]*"; return \}'
        $ReleaseVm | Should -Match 'if \(\$LocalUnsigned\) \{ Assert-LocalUnsignedRun \} else \{ Assert-DisposableRunner \}'
        $ReleaseVm | Should -Not -Match 'LocalUnsigned[^\r\n]*Assert-CleanInitialState'
        $ReleaseVm | Should -Match '(?m)^Assert-CleanInitialState\r?$' # runs in both modes
    }

    It 'compares the installed Markdown icon with a source file that exists' {
        $line = ($ReleaseVm -split "`r?`n") | Where-Object { $_ -match '^\s*\$sourceFileIcon\s*=' } | Select-Object -First 1
        $line | Should -Match "Join-Path \`$repoRoot '([^']+\.ico)'"
        $relative = [regex]::Match($line, "'([^']+\.ico)'").Groups[1].Value
        Test-Path -LiteralPath (Join-Path $RepoRoot $relative) -PathType Leaf | Should -BeTrue
    }

    It 'runs every opt-in post-uninstall Pester assertion instead of leaving it skipped' {
        $ReleaseVm | Should -Match 'uninstall-check\.test\.ps1'
        $ReleaseVm | Should -Match '\$env:QIRTAS_UNINSTALL_TEST\s*=\s*''1'''
        $ReleaseVm | Should -Match '\$env:QIRTAS_INSTALL_DIR\s*=\s*\$installRoot'
        $ReleaseVm | Should -Match 'Invoke-Pester'
        $ReleaseVm | Should -Match 'SkippedCount\s*-ne\s*0'
    }
}

Describe 'TaskDialogMsgBox button-label arity (Inno Setup 6.3.3)' {
    # Inno renders Cancel/No as TaskDialog COMMON buttons, which never take a custom
    # label. Projects/Src/TaskDialog.pas:130-179 builds ButtonIDs from the Buttons
    # constant and then raises "Invalid ButtonLabels" unless
    # Length(ButtonLabels) = Length(ButtonIDs):
    #   MB_OK / MB_OKCANCEL       -> ButtonIDs = [IDOK]                     -> 0 or 1
    #   MB_YESNO / MB_YESNOCANCEL -> ButtonIDs = [IDYES, IDNO]              -> 0 or 2
    #   MB_RETRYCANCEL            -> ButtonIDs = [IDRETRY]                  -> 0 or 1
    #   MB_ABORTRETRYIGNORE       -> ButtonIDs = [IDRETRY,IDIGNORE,IDABORT] -> 3
    # Shipping two labels with MB_OKCANCEL made Setup die on launch with
    # "Runtime error (at 41:1096): Internal error: TaskDialogMsgBox: Invalid
    # ButtonLabels" on every machine that already had the app installed, because
    # InitializeSetup takes that branch for action='same'.
    BeforeAll {
        $script:LabelArity = @{
            'MB_OK'               = @(0, 1)
            'MB_OKCANCEL'         = @(0, 1)
            'MB_YESNO'            = @(0, 2)
            'MB_YESNOCANCEL'      = @(0, 2)
            'MB_RETRYCANCEL'      = @(0, 1)
            'MB_ABORTRETRYIGNORE' = @(3)
        }
        # Anchor on the MB_ constant so the label array is never confused with a
        # Format() argument array earlier in the same call.
        $rx = 'TaskDialogMsgBox\s*\((?<pre>[^;]*?)(?<btn>MB_[A-Z_]+)\s*,\s*\[(?<labels>[^\]]*)\]'
        $script:DialogCalls = [regex]::Matches($Inno, $rx) | ForEach-Object {
            $raw = $_.Groups['labels'].Value.Trim()
            $n = 0
            if ($raw -ne '') { $n = ([regex]::Matches($raw, "'(?:[^']|'')*'")).Count }
            [pscustomobject]@{
                Buttons = $_.Groups['btn'].Value
                Labels  = $n
                Snippet = ($_.Value -replace '\s+', ' ')
            }
        }
    }

    It 'still finds every TaskDialogMsgBox call in setup.iss' {
        @($DialogCalls).Count | Should -Be 4 # plus the other-installer refusal
    }

    It 'passes a legal label count for each Buttons constant' {
        foreach ($c in $DialogCalls) {
            $LabelArity.ContainsKey($c.Buttons) |
                Should -BeTrue -Because "unrecognised Buttons constant '$($c.Buttons)'"
            $c.Labels | Should -BeIn $LabelArity[$c.Buttons] -Because (
                "$($c.Buttons) with $($c.Labels) label(s) raises 'Invalid ButtonLabels' " +
                "at runtime -- $($c.Snippet)")
        }
    }

    It 'never supplies a label for a common Cancel button' {
        foreach ($c in ($DialogCalls | Where-Object { $_.Buttons -like '*CANCEL' })) {
            $c.Labels | Should -BeLessOrEqual 1 -Because (
                'Cancel is a TDCBF_CANCEL_BUTTON common button and takes the system label')
        }
    }
}

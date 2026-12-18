<#
  silent-dir.test.ps1 — a silent Inno install whose /DIR the validator rejects must
  exit non-zero, not wait on a message box nobody can see (/SUPPRESSMSGBOXES does not
  cover a plain [Code] MsgBox).

  Compiles a probe with the pinned ISCC: setup.iss's own NextButtonClick, copied verbatim,
  plus the real dir-validate.pas. PrepareToInstall stops the probe, so it installs nothing.
#>
BeforeAll {
    $script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
    . (Join-Path $RepoRoot 'build\installer\build-policy.ps1')
    $sdPolicy = Get-Content (Join-Path $RepoRoot 'build\installer\toolchain-policy.json') -Raw | ConvertFrom-Json
    $script:SdIscc = if (Test-IsccInstalled) { (Get-TrustedIscc -Policy $sdPolicy -ErrorAction Stop).path } else { $null }

    $setup = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\setup.iss')
    $script:SdHook = [regex]::Match($setup, '(?s)function NextButtonClick\(CurPageID: Integer\): Boolean;.*?\r?\nend;').Value

    $script:SdRoot = Join-Path ([IO.Path]::GetTempPath()) ('qirtas-silent-dir-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $SdRoot | Out-Null
    $validator = Join-Path $RepoRoot 'build\installer\scripts\dir-validate.pas'
    $installerDir = Join-Path $RepoRoot 'build\installer'
    $probe = @"
[Setup]
AppName=Qirtas Reader Silent Dir Probe
AppVersion=1.0.0
DefaultDirName={tmp}\QirtasSilentDirProbe
PrivilegesRequired=lowest
Uninstallable=no
DisableWelcomePage=yes
DisableDirPage=no
DisableProgramGroupPage=yes
DisableReadyPage=yes
OutputDir=$SdRoot
OutputBaseFilename=silent-dir-probe
ShowLanguageDialog=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ar"; MessagesFile: "compiler:Default.isl,$installerDir\ar.isl"

#include "$installerDir\messages.iss"

[Code]
#include "$validator"

$SdHook

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := 'probe stops before installing';
end;
"@
    $script:SdExe = Join-Path $SdRoot 'silent-dir-probe.exe'
    $script:SdCompileExit = $null
    if ($SdIscc) {
        $iss = Join-Path $SdRoot 'probe.iss'
        Set-Content -LiteralPath $iss -Value $probe -Encoding utf8
        & $SdIscc /Q $iss | Out-Null
        $script:SdCompileExit = $LASTEXITCODE
    }

    function script:Invoke-SdProbe([string]$Dir, [string]$LogFile, [string]$Lang = 'en') {
        $arguments = @('/VERYSILENT', '/SUPPRESSMSGBOXES', "/DIR=$Dir", "/LOG=$LogFile", "/LANG=$Lang")
        $proc = Start-Process -FilePath $SdExe -ArgumentList $arguments -PassThru
        if (-not $proc.WaitForExit(20000)) {
            # Setup runs the wizard in a child copy (silent-dir-probe.tmp): stop both.
            Get-Process -Name 'silent-dir-probe.tmp' -ErrorAction SilentlyContinue | Stop-Process -Force
            Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
            return 'hung'
        }
        return $proc.ExitCode
    }
}

AfterAll {
    if ($SdRoot -and (Test-Path -LiteralPath $SdRoot)) {
        Remove-Item -LiteralPath $SdRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Describe 'silent install directory validation' {
    It 'finds the NextButtonClick hook in setup.iss, with its silent branch' {
        $SdHook | Should -Match 'ValidateInstallDir'
        $SdHook | Should -Match 'if WizardSilent then'
    }

    It 'a silent install with a rejected /DIR exits non-zero without waiting on a dialog' {
        if (-not $SdIscc) { Set-ItResult -Skipped -Because 'the pinned Inno Setup compiler is not installed'; return }
        $SdCompileExit | Should -Be 0 -Because 'ISCC compiles the probe'
        Test-Path -LiteralPath $SdExe | Should -BeTrue
        # dir-validate.pas rejects 200+ characters; past 259, Setup refuses the path itself and
        # the hook never runs, so stay between the two.
        $tooLong = 'C:\' + ('a' * 202)
        $log = Join-Path $SdRoot 'rejected.log'
        $code = Invoke-SdProbe $tooLong $log
        $code | Should -Not -Be 'hung'
        $code | Should -Not -Be 0
        # Proves it was our hook, in its silent branch, that stopped Setup.
        Get-Content -Raw -LiteralPath $log | Should -Match '(?s)Refusing the install directory: .*shorter than 200'
    }

    It 'in Arabic, the same refusal carries the Arabic message' {
        if (-not $SdIscc) { Set-ItResult -Skipped -Because 'the pinned Inno Setup compiler is not installed'; return }
        $log = Join-Path $SdRoot 'rejected-ar.log'
        $code = Invoke-SdProbe ('C:\' + ('a' * 202)) $log 'ar'
        $code | Should -Not -Be 'hung'
        $code | Should -Not -Be 0
        # "أقل من 200" (fewer than 200), from messages.iss.
        Get-Content -Raw -Encoding utf8 -LiteralPath $log |
            Should -Match 'Refusing the install directory: (?s).*\u0623\u0642\u0644 \u0645\u0646 200'
    }

    It 'a silent install with an accepted /DIR passes the directory page (control)' {
        if (-not $SdIscc) { Set-ItResult -Skipped -Because 'the pinned Inno Setup compiler is not installed'; return }
        $code = Invoke-SdProbe (Join-Path $SdRoot 'ok') (Join-Path $SdRoot 'accepted.log')
        $code | Should -Not -Be 'hung'
        # Exit code 7: "the preparing-to-install step determined Setup cannot proceed" (Inno
        # Setup exit codes) — the probe's PrepareToInstall, reached past the directory page.
        $code | Should -Be 7
    }
}

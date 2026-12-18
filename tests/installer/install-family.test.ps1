<#
  install-family.test.ps1 — one live install. The Inno setup upgrades its own
  install; a copy that only the NSIS installer put there is refused, never installed
  over (that left the NSIS registration orphaned in Installed apps).

  Compiles a probe with the pinned ISCC: setup.iss's own detection and InitializeSetup,
  copied verbatim, plus the real version-check.pas. The probe's keys are throwaway
  HKCU keys (removed afterwards), so the real installs on this machine are never read.
  PrepareToInstall stops the probe, so it installs nothing. The probe runs per-user
  (no elevation), so it covers the HKCU views only; the HKLM views share the same code.
#>
BeforeAll {
    $script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
    . (Join-Path $RepoRoot 'build\installer\build-policy.ps1')
    $ifPolicy = Get-Content (Join-Path $RepoRoot 'build\installer\toolchain-policy.json') -Raw | ConvertFrom-Json
    $script:IfIscc = if (Test-IsccInstalled) { (Get-TrustedIscc -Policy $ifPolicy -ErrorAction Stop).path } else { $null }

    $setup = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\setup.iss')
    $script:IfHook = [regex]::Match($setup, '(?s)\{ --- Detect .*?(?=\{ --- Validate the chosen directory)').Value

    $ifTag = [Guid]::NewGuid().ToString('N')
    $script:IfOwnKey = "Software\Microsoft\Windows\CurrentVersion\Uninstall\qirtas-family-own-$ifTag"
    $script:IfOtherKey = "Software\Microsoft\Windows\CurrentVersion\Uninstall\qirtas-family-other-$ifTag"
    $script:IfOtherLocKey = "Software\qirtas-family-other-$ifTag"

    $script:IfRoot = Join-Path ([IO.Path]::GetTempPath()) ('qirtas-install-family-' + $ifTag)
    $script:IfAppDir = Join-Path $IfRoot 'app'
    New-Item -ItemType Directory -Path $IfAppDir -Force | Out-Null
    Set-Content -LiteralPath (Join-Path $IfAppDir 'probe-app.exe') -Value 'stub'
    $versionCheck = Join-Path $RepoRoot 'build\installer\scripts\version-check.pas'
    $installerDir = Join-Path $RepoRoot 'build\installer'
    $probe = @"
#define MyAppName "Probe App"
#define MyAppExe "probe-app.exe"
#define AppVersion "1.2.0"

[Setup]
AppName=Qirtas Reader Install Family Probe
AppVersion=1.2.0
DefaultDirName={tmp}\QirtasInstallFamilyProbe
PrivilegesRequired=lowest
Uninstallable=no
DisableWelcomePage=yes
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
OutputDir=$IfRoot
OutputBaseFilename=install-family-probe
ShowLanguageDialog=no

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ar"; MessagesFile: "compiler:Default.isl,$installerDir\ar.isl"

#include "$installerDir\messages.iss"

[Code]
#include "$versionCheck"

const
  UNINSTALL_KEY  = '$IfOwnKey';
  EB_NSIS_KEY    = '$IfOtherKey';
  EB_INSTALL_KEY = '$IfOtherLocKey';
  APP_VERSION    = '{#AppVersion}';

$IfHook

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := 'probe stops before installing';
end;
"@
    $script:IfExe = Join-Path $IfRoot 'install-family-probe.exe'
    $script:IfCompileExit = $null
    if ($IfIscc) {
        $iss = Join-Path $IfRoot 'probe.iss'
        Set-Content -LiteralPath $iss -Value $probe -Encoding utf8
        & $IfIscc /Q $iss | Out-Null
        $script:IfCompileExit = $LASTEXITCODE
    }

    function script:Clear-IfKeys {
        foreach ($k in @($IfOwnKey, $IfOtherKey, $IfOtherLocKey)) {
            Remove-Item -LiteralPath "HKCU:\$k" -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    function script:Set-IfOwn([string]$Version, [string]$Location = $IfAppDir) {
        New-Item -Path "HKCU:\$IfOwnKey" -Force | Out-Null
        New-ItemProperty -LiteralPath "HKCU:\$IfOwnKey" -Name DisplayVersion -Value $Version -Force | Out-Null
        New-ItemProperty -LiteralPath "HKCU:\$IfOwnKey" -Name InstallLocation -Value $Location -Force | Out-Null
    }
    function script:Set-IfOther([string]$Version, [string]$Location) {
        New-Item -Path "HKCU:\$IfOtherKey" -Force | Out-Null
        New-ItemProperty -LiteralPath "HKCU:\$IfOtherKey" -Name DisplayVersion -Value $Version -Force | Out-Null
        New-Item -Path "HKCU:\$IfOtherLocKey" -Force | Out-Null
        New-ItemProperty -LiteralPath "HKCU:\$IfOtherLocKey" -Name InstallLocation -Value $Location -Force | Out-Null
    }
    function script:Invoke-IfProbe([string]$LogFile) {
        $arguments = @('/VERYSILENT', '/SUPPRESSMSGBOXES', "/LOG=$LogFile")
        $proc = Start-Process -FilePath $IfExe -ArgumentList $arguments -PassThru
        if (-not $proc.WaitForExit(20000)) {
            # Setup runs the wizard in a child copy (install-family-probe.tmp): stop both.
            Get-Process -Name 'install-family-probe.tmp' -ErrorAction SilentlyContinue | Stop-Process -Force
            Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
            return 'hung'
        }
        return $proc.ExitCode
    }
}

AfterAll {
    Clear-IfKeys
    if ($IfRoot -and (Test-Path -LiteralPath $IfRoot)) {
        Remove-Item -LiteralPath $IfRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Describe 'one live install across the NSIS and Inno installers' {
    BeforeEach { Clear-IfKeys }

    It 'finds the detection and InitializeSetup in setup.iss' {
        $IfHook | Should -Match 'function InitializeSetup: Boolean;'
        $IfHook | Should -Match 'DecideFamilyAction'
    }

    It 'a silent Inno setup refuses a copy that only the NSIS installer installed' {
        if (-not $IfIscc) { Set-ItResult -Skipped -Because 'the pinned Inno Setup compiler is not installed'; return }
        $IfCompileExit | Should -Be 0 -Because 'ISCC compiles the probe'
        Set-IfOther '1.1.0' $IfAppDir
        $log = Join-Path $IfRoot 'other.log'
        $code = Invoke-IfProbe $log
        $code | Should -Not -Be 'hung'
        # Exit 7 would mean it reached PrepareToInstall, i.e. installed over the NSIS copy.
        $code | Should -Not -Be 7
        $code | Should -Not -Be 0
        Get-Content -Raw -LiteralPath $log | Should -Match 'Refusing to install: Probe App 1\.1\.0 is installed by the standard \(NSIS\) setup'
    }

    It 'its own install is upgraded even when the other installer also registered one' {
        if (-not $IfIscc) { Set-ItResult -Skipped -Because 'the pinned Inno Setup compiler is not installed'; return }
        Set-IfOwn '1.1.0'
        Set-IfOther '1.0.0' $IfAppDir
        $code = Invoke-IfProbe (Join-Path $IfRoot 'own.log')
        $code | Should -Be 7
    }

    It 'a leftover NSIS registration without its program does not block a fresh install' {
        if (-not $IfIscc) { Set-ItResult -Skipped -Because 'the pinned Inno Setup compiler is not installed'; return }
        Set-IfOther '1.1.0' (Join-Path $IfRoot 'gone')
        $code = Invoke-IfProbe (Join-Path $IfRoot 'leftover.log')
        $code | Should -Be 7
    }

    It 'a silent setup refuses to downgrade its own newer install' {
        if (-not $IfIscc) { Set-ItResult -Skipped -Because 'the pinned Inno Setup compiler is not installed'; return }
        Set-IfOwn '1.3.0'
        $log = Join-Path $IfRoot 'newer.log'
        $code = Invoke-IfProbe $log
        $code | Should -Not -Be 'hung'
        $code | Should -Not -Be 7
        Get-Content -Raw -LiteralPath $log | Should -Match 'Refusing silent downgrade'
    }

    It 'nothing installed: a fresh install proceeds (control)' {
        if (-not $IfIscc) { Set-ItResult -Skipped -Because 'the pinned Inno Setup compiler is not installed'; return }
        $code = Invoke-IfProbe (Join-Path $IfRoot 'fresh.log')
        # Exit code 7: the probe's PrepareToInstall, reached past InitializeSetup.
        $code | Should -Be 7
    }
}

<#
  run-tests.ps1 — one-shot driver for the installer test suite.
    1. ensures Pester 5+ is available (installs to CurrentUser if missing)
    2. runs the Pester contract tests
    3. runs the real-Pascal self-test (run-pascal-self-test.ps1) when Inno Setup's
       ISCC.exe is installed; it is skipped, with a warning, only when no ISCC.exe
       exists. An ISCC.exe that fails the pinned policy fails the run. -RequirePascal
       turns the skip into a failure, for a lane that must run the logic tests.
  Exit code is non-zero if any stage that ran fails.

  Usage:  pwsh -File tests/installer/run-tests.ps1 [-RequirePascal]
#>
[CmdletBinding()]
param(
    [switch]$InstallPester,
    [switch]$RequirePascal
)
$ErrorActionPreference = 'Stop'

function Ensure-Pester {
    $have = Get-Module -ListAvailable -Name Pester | Where-Object { $_.Version.Major -ge 5 }
    if ($have) { return $true }
    if (-not $InstallPester) {
        Write-Warning 'Pester 5+ not found. Re-run with -InstallPester, or: Install-Module Pester -Scope CurrentUser -Force -SkipPublisherCheck'
        return $false
    }
    Write-Host 'Installing Pester 5+ (CurrentUser)...' -ForegroundColor Cyan
    Install-Module Pester -Scope CurrentUser -Force -SkipPublisherCheck -MinimumVersion 5.0
    return $true
}

if (-not (Ensure-Pester)) { exit 2 }
Import-Module Pester -MinimumVersion 5.0

$testFiles = @(
    'uninstall-check.test.ps1'
    'installer-security.test.ps1'
    'silent-dir.test.ps1'
    'install-family.test.ps1'
    'safe-delete.test.ps1'
) | ForEach-Object { Join-Path $PSScriptRoot $_ }

Write-Host '== Unit tests ==' -ForegroundColor Cyan
$conf = New-PesterConfiguration
$conf.Run.Path     = $testFiles
$conf.Run.PassThru = $true
$conf.Output.Verbosity = 'Detailed'
$r = Invoke-Pester -Configuration $conf
if ($r.FailedCount -gt 0) {
    Write-Error "Unit tests failed: $($r.FailedCount) failed, $($r.PassedCount) passed."
    exit 1
}
Write-Host "Unit tests: $($r.PassedCount) passed, $($r.SkippedCount) skipped." -ForegroundColor Green
# The compile probes skip when ISCC.exe is absent; a lane that requires the Pascal
# logic must not pass with them skipped. uninstall-check.test.ps1 is opt-in by design.
$probeSkips = @($r.Skipped | Where-Object { (Split-Path -Leaf $_.ScriptBlock.File) -ne 'uninstall-check.test.ps1' })
if ($RequirePascal -and $probeSkips.Count -gt 0) {
    Write-Error "Installer tests required, but $($probeSkips.Count) were skipped: $(($probeSkips | ForEach-Object { $_.ExpandedName }) -join '; ')"
    exit 1
}

Write-Host ''
Write-Host '== Pascal self-test ==' -ForegroundColor Cyan
# Skip only when no ISCC.exe exists at all; run-pascal-self-test.ps1 checks the
# pinned policy itself, so a wrong or tampered compiler fails instead of skipping.
$haveIscc = @($env:ProgramFiles, ${env:ProgramFiles(x86)}) | Where-Object { $_ } |
    Where-Object { Test-Path -LiteralPath (Join-Path $_ 'Inno Setup 6\ISCC.exe') -PathType Leaf }
if (-not $haveIscc) {
    if ($RequirePascal) {
        Write-Error 'Pascal self-test required, but Inno Setup 6 (ISCC.exe) is not installed.'
        exit 1
    }
    Write-Warning 'Pascal self-test skipped: Inno Setup 6 (ISCC.exe) is not installed.'
    exit 0
}
& pwsh -NoProfile -File (Join-Path $PSScriptRoot 'run-pascal-self-test.ps1')
exit $LASTEXITCODE

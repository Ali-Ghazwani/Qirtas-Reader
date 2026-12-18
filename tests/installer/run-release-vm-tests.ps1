<#
  Destructive release-only installer validation.

  This script intentionally installs and uninstalls the signed public artifact
  twice. It is hard-guarded to a fresh GitHub-hosted Windows runner; ordinary
  local/Pester tests remain non-destructive.

  -LocalUnsigned runs the same scenarios against a local, unsigned build in an
  elevated shell on a disposable machine (a VM or Windows Sandbox). It skips only the
  signature checks, refuses to run in CI, and keeps the clean-state refusal, so it never
  overwrites an existing install or its data.
#>
[CmdletBinding(DefaultParameterSetName = 'Signed')]
param(
    [Parameter(Mandatory)][string]$InstallerPath,
    [Parameter(Mandatory)][ValidateSet('Inno', 'NSIS')][string]$Kind,
    [Parameter(Mandatory, ParameterSetName = 'Signed')][ValidatePattern('^[0-9A-Fa-f]{40}$')][string]$CertificateSha1,
    [Parameter(Mandatory, ParameterSetName = 'Signed')][string]$SignToolPath,
    [Parameter(Mandatory, ParameterSetName = 'LocalUnsigned')][switch]$LocalUnsigned
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Assert-Elevated {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Release VM tests require an elevated process.'
    }
}

function Assert-LocalUnsignedRun {
    # A release in CI must never skip signing.
    $inCi = ($env:CI -and $env:CI -notin @('0', 'false')) -or $env:GITHUB_ACTIONS -eq 'true' -or $env:TF_BUILD -or $env:RUNNER_ENVIRONMENT
    if ($inCi) {
        throw '-LocalUnsigned is refused in CI: release runs verify signatures.'
    }
    if (-not [IO.Path]::IsPathFullyQualified($InstallerPath)) {
        throw '-InstallerPath must be an absolute path.'
    }
    Assert-Elevated
    Write-Warning 'LOCAL UNSIGNED RUN: this installs and uninstalls the app system-wide on THIS machine. Signature checks are skipped.'
}

function Assert-DisposableRunner {
    if ($env:CI -ne 'true' -or $env:GITHUB_ACTIONS -ne 'true') {
        throw 'Release VM tests require CI=true and GITHUB_ACTIONS=true.'
    }
    if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
        throw 'Release VM tests run only on a disposable GitHub-hosted Windows runner.'
    }
    if (-not [IO.Path]::IsPathFullyQualified($InstallerPath)) {
        throw '-InstallerPath must be an absolute path.'
    }
    if (-not [IO.Path]::IsPathFullyQualified($SignToolPath)) {
        throw '-SignToolPath must be an absolute path.'
    }
    Assert-Elevated
}

if ($LocalUnsigned) { Assert-LocalUnsignedRun } else { Assert-DisposableRunner }
$InstallerPath = (Resolve-Path -LiteralPath $InstallerPath).Path
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
. (Join-Path $repoRoot 'build\installer\build-policy.ps1')
if (-not $LocalUnsigned) {
    $signTool = Get-TrustedSignTool -ExplicitPath $SignToolPath
    $CertificateSha1 = $CertificateSha1.ToUpperInvariant()
}

$installRoot = Join-Path $env:SystemDrive ("qirtas-release-vm-{0}" -f $Kind.ToLowerInvariant())
$appExe = Join-Path $installRoot 'Qirtas Reader.exe'
$fileIcon = Join-Path $installRoot 'resources\markdown-file-icon.ico'
$sourceFileIcon = Join-Path $repoRoot 'build\icons\markdown-file-icon.ico'
$dataTargets = @(
    (Join-Path $env:APPDATA 'qirtasreader')
    (Join-Path $env:LOCALAPPDATA 'qirtasreader')
)
$arpKey = if ($Kind -eq 'Inno') {
    'Registry::HKEY_LOCAL_MACHINE\Software\Microsoft\Windows\CurrentVersion\Uninstall\{5A4EA789-8742-4354-9CFD-204F4228FE8C}_is1'
} else {
    'Registry::HKEY_LOCAL_MACHINE\Software\Microsoft\Windows\CurrentVersion\Uninstall\9a8cd1d9-6918-5384-abd6-aea46f3c8ba7'
}
# Both installers register the app-owned ProgID and Open-with values, never an
# extension default.
$associationKey = if ($Kind -eq 'Inno') {
    'Registry::HKEY_LOCAL_MACHINE\Software\Classes\.md\shell\Open with Qirtas Reader\command'
} else {
    'Registry::HKEY_LOCAL_MACHINE\Software\Classes\Qirtas.Reader.Markdown\shell\open\command'
}
$defaultIconKey = if ($Kind -eq 'Inno') {
    'Registry::HKEY_LOCAL_MACHINE\Software\Classes\Qirtas.Reader.Markdown\DefaultIcon'
} else {
    'Registry::HKEY_LOCAL_MACHINE\Software\Classes\Qirtas.Reader.Markdown\DefaultIcon'
}
$innoOpenWithKeys = @(
    'Registry::HKEY_LOCAL_MACHINE\Software\Classes\.md\OpenWithProgids'
    'Registry::HKEY_LOCAL_MACHINE\Software\Classes\.markdown\OpenWithProgids'
)
$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$sentinelRoot = Join-Path $tempRoot ("qirtas-release-vm-sentinel-{0}" -f [Guid]::NewGuid().ToString('N'))
$sentinel = Join-Path $sentinelRoot 'external.md'

function Invoke-CheckedProcess {
    param([Parameter(Mandatory)][string]$FilePath, [Parameter(Mandatory)][string[]]$Arguments)
    $process = Start-Process -FilePath $FilePath -ArgumentList $Arguments -Wait -PassThru -WindowStyle Hidden
    if ($process.ExitCode -ne 0) {
        throw "Process failed with exit code $($process.ExitCode): $FilePath $($Arguments -join ' ')"
    }
}

function Assert-SignedFile {
    param([Parameter(Mandatory)][string]$Path)
    if ($LocalUnsigned) { Write-Warning "Signature not checked (local unsigned run): $Path"; return }
    Assert-ReleaseSignature -Path $Path -ExpectedThumbprint $CertificateSha1 | Out-Null
    & $signTool.Path verify /pa /all /v $Path
    if ($LASTEXITCODE -ne 0) { throw "signtool verification failed for $Path" }
}

function Get-ShortcutPaths {
    $roots = @(
        (Join-Path $env:PUBLIC 'Desktop'),
        (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
    )
    return @($roots | Where-Object { Test-Path -LiteralPath $_ } | ForEach-Object {
        Get-ChildItem -LiteralPath $_ -Filter 'Qirtas Reader*.lnk' -File -Recurse -ErrorAction SilentlyContinue
    })
}

function Get-UninstallerPath {
    $candidate = if ($Kind -eq 'Inno') {
        Get-ChildItem -LiteralPath $installRoot -Filter 'unins*.exe' -File | Select-Object -First 1
    } else {
        Get-ChildItem -LiteralPath $installRoot -Filter 'Uninstall*.exe' -File | Select-Object -First 1
    }
    if (-not $candidate) { throw "Installed uninstaller was not found under $installRoot" }
    return $candidate.FullName
}

function Test-RegistryValue {
    param([Parameter(Mandatory)][string]$Key, [Parameter(Mandatory)][string]$ValueName)
    $item = Get-ItemProperty -LiteralPath $Key -ErrorAction SilentlyContinue
    return $null -ne $item -and $null -ne $item.PSObject.Properties[$ValueName]
}

function Assert-CleanInitialState {
    if (Test-Path -LiteralPath $installRoot) { throw "Refusing to reuse existing install path: $installRoot" }
    if (Test-Path -LiteralPath $arpKey) { throw "Refusing to overwrite existing ARP key: $arpKey" }
    if (Test-Path -LiteralPath $associationKey) { throw "Refusing to overwrite existing association: $associationKey" }
    if (Test-Path -LiteralPath $defaultIconKey) { throw "Refusing to overwrite existing document icon registration: $defaultIconKey" }
    foreach ($key in $innoOpenWithKeys) {
        if (Test-RegistryValue -Key $key -ValueName 'Qirtas.Reader.Markdown') {
            throw "Refusing to overwrite existing OpenWithProgids value: $key"
        }
    }
    if (Get-ShortcutPaths) { throw 'Refusing to overwrite existing Qirtas Reader shortcuts.' }
    foreach ($target in $dataTargets) {
        if (Test-Path -LiteralPath $target) { throw "Refusing to overwrite existing app data: $target" }
    }
}

function Invoke-Install {
    $arguments = if ($Kind -eq 'Inno') {
        @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/ALLUSERS', '/TASKS=desktopicon,associatemd', "/DIR=$installRoot")
    } else {
        @('/S', '/allusers', "/D=$installRoot")
    }
    Invoke-CheckedProcess -FilePath $InstallerPath -Arguments $arguments
}

function Invoke-Uninstall {
    param([Parameter(Mandatory)][string]$Uninstaller, [Parameter(Mandatory)][bool]$DeleteUserData)
    $arguments = if ($Kind -eq 'Inno') {
        @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART')
    } else {
        @('/S')
    }
    if ($DeleteUserData) { $arguments += '/DELETEUSERDATA' }
    Invoke-CheckedProcess -FilePath $Uninstaller -Arguments $arguments
}

function Seed-AppData {
    foreach ($target in $dataTargets) {
        New-Item -ItemType Directory -Path $target | Out-Null
        Set-Content -LiteralPath (Join-Path $target 'release-vm-marker.txt') -Value 'delete only when explicitly requested'
    }
}

function Remove-SeededAppData {
    foreach ($target in $dataTargets) {
        $parent = Split-Path -Parent $target
        if (-not (Test-PathWithinRoot -Path $target -Root $parent)) {
            throw "Refusing unexpected app-data cleanup target: $target"
        }
        if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
    }
}

function Assert-InstalledState {
    if (-not (Test-Path -LiteralPath $appExe -PathType Leaf)) { throw "Installed app is missing: $appExe" }
    if (-not (Test-Path -LiteralPath $fileIcon -PathType Leaf)) { throw "Installed Markdown icon is missing: $fileIcon" }
    if (-not (Test-Path -LiteralPath $arpKey)) { throw "ARP key is missing: $arpKey" }
    if (-not (Test-Path -LiteralPath $associationKey)) { throw "Markdown association is missing: $associationKey" }
    if (-not (Test-Path -LiteralPath $defaultIconKey)) { throw "Markdown DefaultIcon key is missing: $defaultIconKey" }

    $registeredIcon = [string](Get-ItemPropertyValue -LiteralPath $defaultIconKey -Name '(default)')
    $registeredIconPath = ($registeredIcon -replace ',\d+\s*$', '').Trim().Trim([char]'"')
    $expectedIconPath = [IO.Path]::GetFullPath($fileIcon)
    if (-not [IO.Path]::IsPathFullyQualified($registeredIconPath) -or
        -not [IO.Path]::GetFullPath($registeredIconPath).Equals($expectedIconPath, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Markdown icon registry value does not resolve to the installed file icon: $registeredIcon"
    }
    if ((Get-FileHash -LiteralPath $fileIcon -Algorithm SHA256).Hash -ne
        (Get-FileHash -LiteralPath $sourceFileIcon -Algorithm SHA256).Hash) {
        throw 'Installed Markdown icon differs from the verified source asset.'
    }
    foreach ($key in $innoOpenWithKeys) {
        if (-not (Test-RegistryValue -Key $key -ValueName 'Qirtas.Reader.Markdown')) {
            throw "OpenWithProgids value is missing: $key"
        }
    }
    if (-not (Get-ShortcutPaths)) { throw 'Expected installed shortcuts were not found.' }
}

# An uninstaller may hand off to a copy of itself in %TEMP% and exit before removal ends.
function Wait-UninstallFinished {
    $deadline = (Get-Date).AddSeconds(60)
    while ((Test-Path -LiteralPath $installRoot) -or (Test-Path -LiteralPath $arpKey) -or
        (Test-Path -LiteralPath $associationKey) -or (Get-ShortcutPaths)) {
        if ((Get-Date) -gt $deadline) {
            Write-Warning 'The uninstaller was still removing files after 60 s.'
            return # Assert-UninstalledState names what remains
        }
        Start-Sleep -Milliseconds 500
    }
}

function Assert-UninstalledState {
    if (Test-Path -LiteralPath $installRoot) { throw "Program directory remains: $installRoot" }
    if (Test-Path -LiteralPath $arpKey) { throw "ARP key remains: $arpKey" }
    if (Test-Path -LiteralPath $associationKey) { throw "Markdown association remains: $associationKey" }
    if (Test-Path -LiteralPath $defaultIconKey) { throw "Markdown DefaultIcon key remains: $defaultIconKey" }
    foreach ($key in $innoOpenWithKeys) {
        if (Test-RegistryValue -Key $key -ValueName 'Qirtas.Reader.Markdown') {
            throw "OpenWithProgids value remains after uninstall: $key"
        }
    }
    if (Get-ShortcutPaths) { throw 'Qirtas Reader shortcuts remain after uninstall.' }
    if ((Get-FileHash -LiteralPath $sentinel -Algorithm SHA256).Hash -ne $script:sentinelHash) {
        throw 'External Markdown sentinel changed during uninstall.'
    }
}
function Assert-AppDataState {
    param([Parameter(Mandatory)][bool]$Deleted)
    foreach ($target in $dataTargets) {
        $exists = Test-Path -LiteralPath $target
        if ($Deleted -and $exists) { throw "App data remains after destructive uninstall: $target" }
        if (-not $Deleted -and -not $exists) { throw "App data was removed by preserve-mode uninstall: $target" }
    }
}

function Invoke-UninstallScenario {
    param([Parameter(Mandatory)][bool]$DeleteUserData)
    Invoke-Install
    Assert-InstalledState
    Seed-AppData
    Assert-SignedFile -Path $appExe
    $uninstaller = Get-UninstallerPath
    Assert-SignedFile -Path $uninstaller
    Invoke-Uninstall -Uninstaller $uninstaller -DeleteUserData $DeleteUserData
    Wait-UninstallFinished
    Assert-UninstalledState
    Assert-AppDataState -Deleted $DeleteUserData
}

Assert-CleanInitialState
Assert-SignedFile -Path $InstallerPath
New-Item -ItemType Directory -Path $sentinelRoot | Out-Null
Set-Content -LiteralPath $sentinel -Value '# User document outside app data'
$script:sentinelHash = (Get-FileHash -LiteralPath $sentinel -Algorithm SHA256).Hash

Invoke-UninstallScenario -DeleteUserData:$false
Remove-SeededAppData
Invoke-UninstallScenario -DeleteUserData:$true

$previousUninstallTest = $env:QIRTAS_UNINSTALL_TEST
$previousInstallDir = $env:QIRTAS_INSTALL_DIR
try {
    $env:QIRTAS_UNINSTALL_TEST = '1'
    $env:QIRTAS_INSTALL_DIR = $installRoot
    $postUninstallResult = Invoke-Pester -Path (Join-Path $repoRoot 'tests\installer\uninstall-check.test.ps1') -PassThru -Output Detailed
    if ($postUninstallResult.FailedCount -ne 0 -or $postUninstallResult.SkippedCount -ne 0) {
        throw "Post-uninstall Pester gate failed: $($postUninstallResult.FailedCount) failed, $($postUninstallResult.SkippedCount) skipped."
    }
} finally {
    $env:QIRTAS_UNINSTALL_TEST = $previousUninstallTest
    $env:QIRTAS_INSTALL_DIR = $previousInstallDir
}

Write-Host "Release uninstall verification passed for $Kind." -ForegroundColor Green

<#
  safe-delete.test.ps1 — deleting the user's app data must never follow a junction.

  The NSIS uninstaller of a per-machine install runs elevated, and the folders it
  deletes (%APPDATA%\qirtasreader, %LOCALAPPDATA%\qirtasreader) are writable by the
  user. A junction planted there must lose only the link, never what it points at.

  Compiles probes with the real code: the QirtasDeleteTree block of installer.nsh
  (with the makensis of the pinned electron-builder NSIS toolset) and cleanup.pas (with the pinned ISCC).
  Each probe deletes a fixture of real folders and junctions in a temporary folder.
  A probe is skipped when its compiler is absent.
#>
BeforeAll {
    $script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
    $script:Nsis = Get-Content -Raw (Join-Path $RepoRoot 'build\installer\installer.nsh')
    . (Join-Path $RepoRoot 'build\installer\build-policy.ps1')

    $script:SdRoot = Join-Path ([IO.Path]::GetTempPath()) ('qirtas-safe-delete-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $SdRoot | Out-Null

    # The NSIS the build uses: electron-builder downloads the toolset package.json pins
    # (build.toolsets.nsis) into this cache on the first `npm run dist`.
    $toolset = (Get-Content -Raw (Join-Path $RepoRoot 'package.json') | ConvertFrom-Json).build.toolsets.nsis
    $cache = Join-Path $env:LOCALAPPDATA "electron-builder\Cache\nsis@$toolset"
    $script:Makensis = Get-ChildItem -Path $cache -Filter makensis.exe -Recurse -ErrorAction SilentlyContinue |
        Where-Object { $_.Directory.Name -eq 'Bin' } | Select-Object -First 1 -ExpandProperty FullName

    $policy = Get-Content (Join-Path $RepoRoot 'build\installer\toolchain-policy.json') -Raw | ConvertFrom-Json
    $script:Iscc = if (Test-IsccInstalled) { (Get-TrustedIscc -Policy $policy -ErrorAction Stop).path } else { $null }

    # One fixture: a top-level junction, and a real folder that holds files, a real
    # subfolder and a junction. Every junction points at a "victim" folder outside.
    function New-Fixture([string]$Name) {
        $root = Join-Path $SdRoot $Name
        New-Item -ItemType Directory -Path (Join-Path $root 'victimTop'), (Join-Path $root 'victimNested'),
            (Join-Path $root 'data\sub') | Out-Null
        Set-Content (Join-Path $root 'victimTop\keep.txt') 'keep'
        Set-Content (Join-Path $root 'victimNested\keep.txt') 'keep'
        Set-Content (Join-Path $root 'data\own.txt') 'own'
        Set-Content (Join-Path $root 'data\sub\deep.txt') 'deep'
        Set-ItemProperty (Join-Path $root 'data\sub\deep.txt') -Name IsReadOnly -Value $true
        New-Item -ItemType Junction -Path (Join-Path $root 'linkTop') -Target (Join-Path $root 'victimTop') | Out-Null
        New-Item -ItemType Junction -Path (Join-Path $root 'data\link') -Target (Join-Path $root 'victimNested') | Out-Null
        return $root
    }

    function Invoke-Probe([string]$Exe, [string[]]$Arguments) {
        $p = Start-Process -FilePath $Exe -ArgumentList $Arguments -Wait -PassThru -WindowStyle Hidden
        return $p.ExitCode
    }
}

AfterAll {
    if ($SdRoot -and (Test-Path -LiteralPath $SdRoot)) {
        # Remove the junctions first so the cleanup itself cannot follow them.
        Get-ChildItem -LiteralPath $SdRoot -Recurse -Force -Attributes ReparsePoint -ErrorAction SilentlyContinue |
            ForEach-Object { [IO.Directory]::Delete($_.FullName) }
        Remove-Item -LiteralPath $SdRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Describe 'NSIS uninstaller data deletion' {
    It 'never deletes app data with RMDir /r, which follows junctions' {
        $Nsis | Should -Not -Match 'RMDir\s+/r\s+"\$(LOCAL)?APPDATA'
    }

    It 'turns on RedirectionGuard before it deletes app data' {
        $block = [regex]::Match($Nsis, '(?s)\$\{If\} \$QirtasDeleteUserData == "1".*?\$\{EndIf\}').Value
        $block | Should -Match "SetProcessMitigationPolicy\(i 16, \*i 1, i 4\)"
        $guard = $block.IndexOf('SetProcessMitigationPolicy')
        $guard | Should -BeLessThan $block.IndexOf('Call un.QirtasDeleteTree')
        ([regex]::Matches($block, 'Call un\.QirtasDeleteTree')).Count | Should -Be 2
    }

    It 'QirtasDeleteTree deletes real folders and files, and only the link of a junction' {
        if (-not $Makensis) { Set-ItResult -Skipped -Because 'electron-builder has not cached makensis.exe (run npm run dist once)'; return }
        $func = [regex]::Match($Nsis, '(?s); >>> QirtasDeleteTree.*?; <<< QirtasDeleteTree').Value
        $func | Should -Not -BeNullOrEmpty
        $dir = Join-Path $SdRoot 'nsis'
        New-Item -ItemType Directory -Path $dir | Out-Null
        $probe = @"
Unicode true
OutFile "probe.exe"
RequestExecutionLevel user
SilentInstall silent
!include "FileFunc.nsh"
!include "LogicLib.nsh"
$func
!insertmacro QirtasDeleteTreeFunction ""
Section
  `${GetParameters} `$0
  `${GetOptions} `$0 "/T=" `$1
  Push "`$1\linkTop"
  Call QirtasDeleteTree
  Push "`$1\data"
  Call QirtasDeleteTree
SectionEnd
"@
        Set-Content -LiteralPath (Join-Path $dir 'probe.nsi') -Value $probe -Encoding utf8
        $out = & $Makensis -V2 (Join-Path $dir 'probe.nsi') 2>&1
        $LASTEXITCODE | Should -Be 0 -Because ($out -join "`n")

        $root = New-Fixture 'nsis-fixture'
        Invoke-Probe (Join-Path $dir 'probe.exe') @("/T=$root") | Should -Be 0

        Test-Path -LiteralPath (Join-Path $root 'victimTop\keep.txt') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $root 'victimNested\keep.txt') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $root 'linkTop') | Should -BeFalse
        Test-Path -LiteralPath (Join-Path $root 'data') | Should -BeFalse
    }
}

Describe 'Inno uninstaller data deletion' {
    It 'CU_DeleteAndCheck deletes real folders and files, and only the link of a junction' {
        if (-not $Iscc) { Set-ItResult -Skipped -Because 'Inno Setup 6 (ISCC.exe) is not installed'; return }
        $dir = Join-Path $SdRoot 'inno'
        New-Item -ItemType Directory -Path $dir | Out-Null
        $scripts = Join-Path $RepoRoot 'build\installer\scripts'
        $probe = @"
[Setup]
AppName=Qirtas Reader Safe Delete Probe
AppVersion=1.0.0
DefaultDirName={tmp}\QirtasSafeDeleteProbe
PrivilegesRequired=lowest
Uninstallable=no
OutputDir=$dir
OutputBaseFilename=probe

[Code]
#include "$scripts\file-class.pas"
#include "$scripts\cleanup.pas"

function InitializeSetup(): Boolean;
var
  Root: string;
begin
  Root := ExpandConstant('{param:T|}');
  CU_DeleteAndCheck(Root + '\linkTop');
  CU_DeleteAndCheck(Root + '\data');
  Result := False;
end;
"@
        Set-Content -LiteralPath (Join-Path $dir 'probe.iss') -Value $probe -Encoding utf8
        $out = & $Iscc /Q (Join-Path $dir 'probe.iss') 2>&1
        $LASTEXITCODE | Should -Be 0 -Because ($out -join "`n")

        $root = New-Fixture 'inno-fixture'
        $null = Invoke-Probe (Join-Path $dir 'probe.exe') @('/VERYSILENT', '/SUPPRESSMSGBOXES', "/T=$root")

        Test-Path -LiteralPath (Join-Path $root 'victimTop\keep.txt') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $root 'victimNested\keep.txt') | Should -BeTrue
        Test-Path -LiteralPath (Join-Path $root 'linkTop') | Should -BeFalse
        Test-Path -LiteralPath (Join-Path $root 'data') | Should -BeFalse
    }
}

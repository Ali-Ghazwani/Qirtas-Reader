<#
  uninstall-check.test.ps1 — real post-uninstall filesystem/registry verification.
    Opt-in: runs only when $env:QIRTAS_UNINSTALL_TEST is set (after an actual
    install+uninstall on a Windows machine/VM), and reads $env:QIRTAS_INSTALL_DIR
    for the program path. The cleanup target lists themselves are pinned against
    cleanup.pas in installer-security.test.ps1.
#>

Describe 'Post-uninstall machine state' -Skip:(-not $env:QIRTAS_UNINSTALL_TEST) {
    It 'program directory is gone' {
        Test-Path $env:QIRTAS_INSTALL_DIR | Should -BeFalse
    }
    It 'roaming and local app-data are gone (full uninstall)' {
        Test-Path (Join-Path $env:APPDATA 'qirtasreader') | Should -BeFalse
        Test-Path (Join-Path $env:LOCALAPPDATA 'qirtasreader') | Should -BeFalse
    }
    # The gate runs after both installers. It checked only the Inno key, which an
    # NSIS run never writes; now each installer's key is checked, per machine and per user.
    It 'ARP/uninstall registry key is gone (<Name>)' -ForEach @(
        @{ Name = 'Inno, per machine'; Key = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{5A4EA789-8742-4354-9CFD-204F4228FE8C}_is1' }
        @{ Name = 'Inno, per user'; Key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{5A4EA789-8742-4354-9CFD-204F4228FE8C}_is1' }
        @{ Name = 'NSIS, per machine'; Key = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\9a8cd1d9-6918-5384-abd6-aea46f3c8ba7' }
        @{ Name = 'NSIS, per user'; Key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\9a8cd1d9-6918-5384-abd6-aea46f3c8ba7' }
    ) {
        Test-Path $Key | Should -BeFalse
    }
}

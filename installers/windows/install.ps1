# Puts Armstrong where the `armstrong` command finds it. Run it again to update.
#   powershell -ExecutionPolicy Bypass -File installers\windows\install.ps1
$ErrorActionPreference = 'Stop'

$from = @(
  (Join-Path $PSScriptRoot 'armstrong.exe')                              # next to this script, in a download
  (Join-Path $env:LOCALAPPDATA 'Armstrong-build\release\armstrong.exe')  # built here with: npm run build
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $from) { throw 'armstrong.exe was not found. Build it first: npm run build' }

$bin = Join-Path $env:USERPROFILE '.local\bin'
$to = Join-Path $bin 'armstrong.exe'
New-Item -ItemType Directory -Force $bin | Out-Null
Get-ChildItem $bin -Filter 'armstrong.*.old' | ForEach-Object { try { Remove-Item $_.FullName } catch {} }
if (Test-Path $to) {
  # Windows will not overwrite a running program, but it will rename it.
  Rename-Item $to ("armstrong.{0}.old" -f (Get-Date -Format 'yyyyMMddHHmmss'))
}
Copy-Item $from $to

$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
$path = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$places = $path -split ';' | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') }
if ($places -notcontains $bin) {
  $key.SetValue('Path', ($path.TrimEnd(';') + ';' + $bin).TrimStart(';'), 'ExpandString')
  [Environment]::SetEnvironmentVariable('ARMSTRONG_INSTALL', $null, 'User')  # tells Windows that the list changed
  Write-Host "Added $bin to your PATH. Open a new PowerShell to use it."
}
$key.Close()

$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'Armstrong.lnk'))
$link.TargetPath = $to
$link.WorkingDirectory = $env:USERPROFILE
$link.Save()
& "$env:SystemRoot\System32\ie4uinit.exe" -show  # Windows keeps old icons until it is told to look again

Write-Host "Armstrong is installed. Type: armstrong"

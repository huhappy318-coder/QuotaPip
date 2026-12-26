# The NSIS smoke test belongs on a disposable, unprovisioned GitHub runner.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or !$env:RUNNER_TEMP) {
  throw 'Use a fresh GitHub-hosted runner'
}
foreach ($hive in 'HKCU:', 'HKLM:') {
  if (Test-Path "$hive\Software\Microsoft\Windows\CurrentVersion\Uninstall\QuotaPip") {
    throw 'Found an existing installation'
  }
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$setup = (Resolve-Path "dist-windows\QuotaPip_${version}_x64-setup.exe").Path
$compiled = 'src-tauri\target\x86_64-pc-windows-msvc\release\quotapip.exe'
$dest = Join-Path $env:RUNNER_TEMP ("quotapip-" + [guid]::NewGuid().ToString('n'))
New-Item -ItemType Directory -Path $dest | Out-Null

function Invoke-QuotaPipInstaller([string]$File, [string]$Arguments) {
  $installer = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru
  if (!$installer.WaitForExit(150000)) { throw "Installer timed out at $File" }
  if ($installer.ExitCode -ne 0) { throw "Installer failed with exit code $($installer.ExitCode)" }
}

# NSIS expects /D last, without quotes, even for paths containing spaces.
Invoke-QuotaPipInstaller $setup "/S /D=$dest"
$exe = Join-Path $dest 'quotapip.exe'
$installed = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
if ($installed -ne (Get-FileHash -LiteralPath $compiled -Algorithm SHA256).Hash) {
  throw 'Installed and built programs differ'
}
$info = [Diagnostics.FileVersionInfo]::GetVersionInfo($exe)
$actual = "$($info.FileMajorPart).$($info.FileMinorPart).$($info.FileBuildPart)"
if ($actual -ne $version) { throw "Expected $version, installed $actual" }
$app = Start-Process -FilePath $exe -WorkingDirectory $dest -PassThru
if ($app.WaitForExit(10000)) { throw "Premature exit code $($app.ExitCode)" }
$app.Kill($true)
if (!$app.WaitForExit(10000)) { throw 'Test app did not exit' }
Invoke-QuotaPipInstaller (Join-Path $dest 'uninstall.exe') "/S _?=$dest"
if (Test-Path -LiteralPath $exe) { throw 'Uninstall left the executable in place' }
Write-Host "Verified Windows install, launch and removal of QuotaPip $version ($installed)"

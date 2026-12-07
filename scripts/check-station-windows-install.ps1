$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:GITHUB_ACTIONS -ne 'true') {
  throw 'run installer registration tests on a clean hosted Windows runner'
}

$version = (Get-Content resources/station/product.json -Raw | ConvertFrom-Json).version
$setup = (Get-Item -LiteralPath "release/station/meshcord-$version-win-x64-setup.exe").FullName
$programs = Join-Path $env:LOCALAPPDATA Programs
$fresh = Join-Path $programs 'meshcord-station'
$preview = Join-Path $programs 'meshcord-station-preview'
# This is the actual NSIS registration used by the station alpha releases.
$registration = 'HKCU:\Software\d2c7d544-c451-5e98-8594-5b19dbf59ede'
if ((Test-Path $fresh) -or (Test-Path $preview) -or (Test-Path $registration)) {
  throw 'installer fixture requires a clean runner'
}
function Install-Fixture([string]$installer, [string]$expected, [string[]]$extraArguments = @()) {
  $arguments = @('/S', '/currentuser') + $extraArguments
  $result = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  if ($result.ExitCode -ne 0) { throw "installer failed: $($result.ExitCode)" }
  if (!(Test-Path (Join-Path $expected 'meshcord-station.exe'))) { throw "missing app at $expected" }
  if ((Get-ItemPropertyValue -Path $registration -Name InstallLocation) -ne $expected) {
    throw 'installer registered an unexpected directory'
  }
}
function Confirm-CandidatePayload([string]$installed) {
  foreach ($file in @('resources/app.asar', 'resources/station/meshcord.cjs')) {
    $expected = (Get-FileHash -LiteralPath (Join-Path 'release/station/win-unpacked' $file) -Algorithm SHA256).Hash
    $actual = (Get-FileHash -LiteralPath (Join-Path $installed $file) -Algorithm SHA256).Hash
    if ($actual -ne $expected) { throw "installed $file differs from the tested candidate" }
  }
}
Install-Fixture $setup $fresh
Confirm-CandidatePayload $fresh
$uninstaller = @(Get-ChildItem -LiteralPath $fresh -File -Filter 'Uninstall*.exe')
if ($uninstaller.Count -ne 1) { throw 'missing installed uninstaller' }
$result = Start-Process -FilePath $uninstaller[0].FullName -ArgumentList '/S','/currentuser' -Wait -PassThru -WindowStyle Hidden
if ($result.ExitCode -ne 0 -or (Test-Path $registration)) { throw 'test uninstall failed' }

# Preserve the registered location even for installations that kept their preview directory.
$baseline = Join-Path $env:RUNNER_TEMP 'meshcord-2.1.0-win-x64-setup.exe'
Invoke-WebRequest -Uri 'https://github.com/Fuiste/meshcord/releases/download/v2.1.0/meshcord-2.1.0-win-x64-setup.exe' -OutFile $baseline
if ((Get-FileHash -LiteralPath $baseline -Algorithm SHA256).Hash -ne 'c8d7ef8590dec5da9893c69748113a55e0e1a0503579f83f8d3a453525bca0ed') {
  throw 'published v2.1.0 installer checksum mismatch'
}
Install-Fixture $baseline $preview @("/D=$preview")
node scripts/check-station-desktop-upgrade.mjs seed (Join-Path $preview 'meshcord-station.exe')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Install-Fixture $setup $preview
Confirm-CandidatePayload $preview
node scripts/check-station-desktop-upgrade.mjs verify (Join-Path $preview 'meshcord-station.exe')
exit $LASTEXITCODE

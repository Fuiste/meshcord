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
function Install-Fixture([string]$expected, [string[]]$extraArguments = @()) {
  $arguments = @('/S', '/currentuser') + $extraArguments
  $result = Start-Process -FilePath $setup -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  if ($result.ExitCode -ne 0) { throw "installer failed: $($result.ExitCode)" }
  if (!(Test-Path (Join-Path $expected 'meshcord-station.exe'))) { throw "missing app at $expected" }
  if ((Get-ItemPropertyValue -Path $registration -Name InstallLocation) -ne $expected) {
    throw 'installer registered an unexpected directory'
  }
}
Install-Fixture $fresh
$uninstaller = @(Get-ChildItem -LiteralPath $fresh -File -Filter 'Uninstall*.exe')
if ($uninstaller.Count -ne 1) { throw 'missing installed uninstaller' }
$result = Start-Process -FilePath $uninstaller[0].FullName -ArgumentList '/S','/currentuser' -Wait -PassThru -WindowStyle Hidden
if ($result.ExitCode -ne 0 -or (Test-Path $registration)) { throw 'test uninstall failed' }

# Populate the old registered directory, then upgrade it with the default installer command.
# Both passes use the real NSIS installer and uninstaller.
Install-Fixture $preview @("/D=$preview")
Install-Fixture $preview
node scripts/check-station-desktop-upgrade.mjs (Join-Path $preview 'meshcord-station.exe')
exit $LASTEXITCODE

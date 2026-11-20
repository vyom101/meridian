$ErrorActionPreference = 'Stop'
$placementMobileRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$placementSigningInfo = Join-Path $placementMobileRoot 'signing/placement-upload.private.json'
$placementKeyPath = Join-Path $placementMobileRoot 'signing/placement-upload.jks'
if (!(Test-Path -LiteralPath $placementSigningInfo -PathType Leaf) -or !(Test-Path -LiteralPath $placementKeyPath -PathType Leaf)) { throw 'The local upload key and its private details are required.' }
$placementKeyDetails = Get-Content -LiteralPath $placementSigningInfo -Raw | ConvertFrom-Json
if ($placementKeyDetails.alias -ne 'placement-upload' -or !$placementKeyDetails.password) { throw 'The upload key details are invalid.' }
$env:PLACEMENT_ANDROID_KEYSTORE = $placementKeyPath
$env:PLACEMENT_ANDROID_KEY_PASSWORD = $placementKeyDetails.password
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android/Sdk'
try {
  Push-Location (Join-Path $placementMobileRoot 'android')
  & .\gradlew.bat bundleRelease assembleRelease lintRelease --no-daemon --max-workers=2
  if ($LASTEXITCODE -ne 0) { throw "Android bundle build failed ($LASTEXITCODE)." }
} finally {
  Pop-Location
  Remove-Item Env:PLACEMENT_ANDROID_KEYSTORE -ErrorAction SilentlyContinue
  Remove-Item Env:PLACEMENT_ANDROID_KEY_PASSWORD -ErrorAction SilentlyContinue
}

$ErrorActionPreference = 'Stop'
$placementMobileRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$placementBundle = Join-Path $placementMobileRoot 'android/app/build/outputs/bundle/release/app-release.aab'
$placementKeyPath = Join-Path $placementMobileRoot 'signing/placement-upload.jks'
$placementSigningInfo = Join-Path $placementMobileRoot 'signing/placement-upload.private.json'
$placementManifestPath = Join-Path $placementMobileRoot 'android/app/build/intermediates/merged_manifests/release/processReleaseManifest/AndroidManifest.xml'
$placementKeyDetails = Get-Content -LiteralPath $placementSigningInfo -Raw | ConvertFrom-Json

try {
  $env:PLACEMENT_KEY_SECRET = $placementKeyDetails.password
  $placementVerification = (& jarsigner -verify $placementBundle 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0 -or $placementVerification -notmatch 'jar verified') { throw 'Bundle signature verification failed.' }
  $placementKeyCertificate = (& keytool -list -v -keystore $placementKeyPath -alias 'placement-upload' -storepass:env PLACEMENT_KEY_SECRET 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) { throw 'Upload key could not be read.' }
  $placementBundleCertificate = (& keytool -printcert -jarfile $placementBundle 2>&1 | Out-String)
  if ($LASTEXITCODE -ne 0) { throw 'Bundle signing certificate could not be read.' }
  $placementKeyFingerprint = [regex]::Match($placementKeyCertificate, 'SHA256:\s*([A-F0-9:]+)').Groups[1].Value
  $placementBundleFingerprint = [regex]::Match($placementBundleCertificate, 'SHA256:\s*([A-F0-9:]+)').Groups[1].Value
  if (!$placementKeyFingerprint -or $placementKeyFingerprint -ne $placementBundleFingerprint) { throw 'Bundle signing certificate does not match the local upload key.' }

  [xml]$placementManifest = Get-Content -LiteralPath $placementManifestPath -Raw
  $placementSdk = $placementManifest.manifest.'uses-sdk'.GetAttribute('targetSdkVersion', 'http://schemas.android.com/apk/res/android')
  if ($placementManifest.manifest.package -ne 'com.jasondsouza.placement' -or $placementSdk -ne '36') { throw 'Unexpected Android package or target SDK.' }

  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $placementZip = [IO.Compression.ZipFile]::OpenRead($placementBundle)
  try {
    $placementEntryNames = @($placementZip.Entries | ForEach-Object { $_.FullName })
    foreach ($placementRequired in @('base/assets/capacitor.config.json', 'base/assets/capacitor.plugins.json', 'base/assets/public/index.html', 'base/assets/public/main.js')) {
      if ($placementRequired -notin $placementEntryNames) { throw "Missing bundle component: $placementRequired" }
    }
    if ($placementEntryNames | Where-Object { $_ -match '(?i)(\.jks|\.keystore|\.private\.|/\.env)' }) { throw 'Private signing or environment file found in bundle.' }
    $placementPluginReader = [IO.StreamReader]::new($placementZip.GetEntry('base/assets/capacitor.plugins.json').Open())
    try { $placementPlugins = $placementPluginReader.ReadToEnd() | ConvertFrom-Json } finally { $placementPluginReader.Dispose() }
    $placementNativePluginFound = $false
    $placementTrustedLauncherFound = $false
    foreach ($placementDexEntry in $placementZip.Entries | Where-Object { $_.FullName -match '^base/dex/.*\.dex$' }) {
      $placementDexStream = $placementDexEntry.Open()
      $placementDexMemory = [IO.MemoryStream]::new()
      try {
        $placementDexStream.CopyTo($placementDexMemory)
        $placementDexText = [Text.Encoding]::ASCII.GetString($placementDexMemory.ToArray())
        if ($placementDexText.Contains('Lcom/jasondsouza/placement/PlacementBrowserPlugin;')) { $placementNativePluginFound = $true }
        if ($placementDexText.Contains('Lcom/google/androidbrowserhelper/trusted/TwaLauncher;')) { $placementTrustedLauncherFound = $true }
      } finally { $placementDexStream.Dispose(); $placementDexMemory.Dispose() }
    }
    if (!$placementNativePluginFound -or !$placementTrustedLauncherFound) { throw 'Trusted workspace launcher classes are missing.' }
  } finally { $placementZip.Dispose() }

  [pscustomobject]@{
    packageId = $placementManifest.manifest.package
    targetSdk = $placementSdk
    signedWithUploadKey = $true
    trustedWorkspaceLauncherIncluded = $true
    bytes = (Get-Item -LiteralPath $placementBundle).Length
    sha256 = (Get-FileHash -LiteralPath $placementBundle -Algorithm SHA256).Hash
  } | ConvertTo-Json
} finally {
  Remove-Item Env:PLACEMENT_KEY_SECRET -ErrorAction SilentlyContinue
}

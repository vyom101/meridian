param([Parameter(Mandatory=$true)][string]$AppOrigin)
$ErrorActionPreference = 'Stop'
$originUri = [Uri]$AppOrigin
if (-not $originUri.IsAbsoluteUri -or $originUri.Scheme -ne 'https' -or $originUri.UserInfo -or $originUri.Query -or $originUri.Fragment -or $originUri.AbsolutePath -ne '/') {
  throw 'Use the exact HTTPS hosted app origin.'
}
$workspacePath = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$canonicalOrigin = $originUri.GetLeftPart([UriPartial]::Authority)
$packagePath = [IO.Path]::GetFullPath((Join-Path $workspacePath ('tmp/hosted-extension-' + [Guid]::NewGuid().ToString('N'))))
$downloadDirectory = Join-Path $workspacePath 'public/downloads'
if (-not $packagePath.StartsWith($workspacePath + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid package directory.' }
New-Item -ItemType Directory -Path $packagePath -Force | Out-Null
New-Item -ItemType Directory -Path $downloadDirectory -Force | Out-Null
$fileNames = @('manifest.json','config.js','core.js','content.js','background.js','popup.html','popup.css','popup.js')
foreach ($fileName in $fileNames) { Copy-Item -LiteralPath (Join-Path $workspacePath ('extension/' + $fileName)) -Destination (Join-Path $packagePath $fileName) }
$configText = 'export const APP_ORIGIN = ' + (ConvertTo-Json -InputObject $canonicalOrigin -Compress) + ";`n" + 'export const APP_PERMISSION = ' + (ConvertTo-Json -InputObject ($canonicalOrigin + '/*') -Compress) + ";`n"
Set-Content -LiteralPath (Join-Path $packagePath 'config.js') -Value $configText -Encoding utf8NoBOM
$manifestPath = Join-Path $packagePath 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
$manifest.optional_host_permissions = @($canonicalOrigin + '/*')
$manifest | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath $manifestPath -Encoding utf8NoBOM
$archivePath = Join-Path $downloadDirectory 'next-move-hosted-extension.zip'
$archiveFiles = $fileNames | ForEach-Object { Join-Path $packagePath $_ }
Compress-Archive -LiteralPath $archiveFiles -DestinationPath $archivePath -Force
Write-Output 'Hosted extension packaged with one exact optional backend permission.'
